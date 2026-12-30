const mongoose = require('mongoose');
const PaySettings = require('../models/RaterPaySettings');
const TimeLog = require('../models/RaterTimeLog');
const Payout = require('../models/RaterPayout');
const Bonus = require('../models/RaterBonus');
const User = require('../models/User');
const { asyncHandler, ApiError } = require('../middleware/errorHandler');
const { isSunday, periodFor, listPeriods, today } = require('../lib/period');
const { money, rateFor, summarise } = require('../lib/pay');
const { getSettings, assertOpen } = require('./raterController');
const { ledger, totalsOf } = require('../lib/partner');


// ── Who may work on US Rater ────────────────────────────────────────────────
const listRaters = asyncHandler(async (req, res) => {
  const users = await User.find({ role: 'user' })
    .select('name email isApproved usraterBadge')
    .sort({ name: 1 })
    .allowDiskUse(true);
  res.json({ success: true, data: users });
});

const setAccess = (granted) =>
  asyncHandler(async (req, res) => {
    const user = await User.findOneAndUpdate(
      { _id: req.params.userId, role: 'user' },
      { usraterBadge: granted },
      { returnDocument: 'after' },
    );
    if (!user) throw new ApiError('User not found.', 404);
    res.json({ success: true, data: { _id: user._id, usraterBadge: user.usraterBadge } });
  });

/** Figures for the Projects Overview card. */
const overview = asyncHandler(async (req, res) => {
  const settings = await PaySettings.findById('pay');
  const period = settings ? periodFor(settings.anchorDate, today()) : null;
  const [raters, pendingLogs, logs] = await Promise.all([
    User.countDocuments({ role: 'user', usraterBadge: true }),
    TimeLog.countDocuments({ status: 'pending' }),
    period ? TimeLog.find({ date: { $gte: period.start, $lte: period.end } }) : [],
  ]);
  const hourlyRate = period ? rateFor(settings.rates, period.start) : null;
  const totals = summarise(logs, hourlyRate);
  const company = totalsOf(await ledger()); // all periods with money recorded
  res.json({ success: true, data: { raters, pendingLogs, period, hourlyRate, hours: totals.hours, earnings: totals.base, company } });
});

const listLogs = asyncHandler(async (req, res) => {
  const status = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
  const logs = await TimeLog.find({ status })
    .sort({ date: status === 'pending' ? 1 : -1 })
    .limit(200)
    .populate('worker', 'name email');
  res.json({ success: true, data: logs });
});

const vetLog = asyncHandler(async (req, res) => {
  const { decision, adminHours, adminQuality, adminNotes } = req.body;
  if (!['approved', 'rejected'].includes(decision)) throw new ApiError('decision must be approved or rejected.', 400);
  const log = await TimeLog.findById(req.params.id);
  if (!log) throw new ApiError('Entry not found.', 404);
  if (String(log.worker) === String(req.user._id)) throw new ApiError('You cannot vet your own entry.', 403);
  await assertOpen(await getSettings(), log.worker, log.date);

  const optional = (v, max, label) => {
    if (v === undefined || v === null || v === '') return undefined;
    const n = Number(v);
    if (!(n >= 0 && n <= max)) throw new ApiError(`${label} must be between 0 and ${max}.`, 400);
    return money(n);
  };
  log.status = decision;
  log.adminHours = optional(adminHours, 168, 'Hours');
  log.adminQuality = optional(adminQuality, 100, 'Quality');
  log.adminNotes = String(adminNotes || '').slice(0, 500);
  log.vettedBy = req.user._id;
  log.vettedAt = new Date();
  await log.save();
  res.json({ success: true, data: log });
});

const readSettings = asyncHandler(async (req, res) => {
  const settings = await PaySettings.findById('pay');
  const now = today();
  res.json({
    success: true,
    data: {
      settings,
      today: now,
      periods: settings ? listPeriods(settings.anchorDate, now) : [],
      scheduleLocked: Boolean(await Payout.exists({})),
    },
  });
});

/** First-time setup, or moving the first Sunday while nothing has been paid. */
const saveSchedule = asyncHandler(async (req, res) => {
  const { anchorDate, hourlyRate } = req.body;
  if (!isSunday(anchorDate)) throw new ApiError('The first pay period must start on a Sunday.', 400);
  if (await Payout.exists({})) {
    throw new ApiError('The schedule is locked because payments have been recorded.', 409);
  }
  const existing = await PaySettings.findById('pay');
  const rate = Number(hourlyRate || (existing && rateFor(existing.rates, '9999-12-31')));
  if (!(rate > 0)) throw new ApiError('Enter an hourly rate above zero.', 400);
  const settings = await PaySettings.findByIdAndUpdate(
    'pay',
    { anchorDate, rates: [{ effectiveFrom: anchorDate, hourlyRate: money(rate), setBy: req.user._id }] },
    { upsert: true, returnDocument: 'after', runValidators: true },
  );
  res.json({ success: true, data: settings });
});

/** A new rate applies from the chosen period onward. Paid periods never change. */
const setRate = asyncHandler(async (req, res) => {
  const settings = await getSettings();
  const { effectiveFrom } = req.body;
  const rate = money(Number(req.body.hourlyRate));
  if (!(rate > 0)) throw new ApiError('Enter an hourly rate above zero.', 400);
  if (periodFor(settings.anchorDate, String(effectiveFrom))?.start !== effectiveFrom) {
    throw new ApiError('Choose the first day of a pay period.', 400);
  }
  if (await Payout.exists({ periodStart: { $gte: effectiveFrom } })) {
    throw new ApiError('That period, or a later one, has payments recorded.', 409);
  }
  settings.rates = [
    ...settings.rates.filter((r) => r.effectiveFrom < effectiveFrom),
    { effectiveFrom, hourlyRate: rate, setBy: req.user._id },
  ];
  await settings.save();
  res.json({ success: true, data: settings });
});

const loadPeriod = async (start) => {
  const settings = await getSettings();
  const period = periodFor(settings.anchorDate, String(start));
  if (!period || period.start !== start) throw new ApiError('Unknown pay period.', 404);
  return { settings, period, hourlyRate: rateFor(settings.rates, period.start) };
};

const payroll = asyncHandler(async (req, res) => {
  const { period, hourlyRate } = await loadPeriod(req.params.start);
  const [users, logs, payouts, bonuses] = await Promise.all([
    // Raters with access, plus anyone who logged time before access was removed.
    User.find({
      role: 'user',
      $or: [
        { usraterBadge: true },
        { _id: { $in: await TimeLog.distinct('worker', { date: { $gte: period.start, $lte: period.end } }) } },
      ],
    }).sort({ name: 1 }),
    TimeLog.find({ date: { $gte: period.start, $lte: period.end } }),
    Payout.find({ periodStart: period.start }),
    Bonus.find({ status: 'pending' }),
  ]);
  const rows = users.map((u) => {
    const id = String(u._id);
    const payout = payouts.find((p) => String(p.user) === id) || null;
    const totals = summarise(logs.filter((l) => String(l.worker) === id), hourlyRate);
    const bonus = money(bonuses.filter((b) => String(b.user) === id).reduce((s, b) => s + b.amount, 0));
    return {
      user: { _id: id, name: u.name, email: u.email, bankDetails: u.bankDetails },
      ...totals,
      bonus,
      total: money(totals.base + bonus),
      payout,
    };
  });
  res.json({ success: true, data: { period, hourlyRate, ended: period.end < today(), rows } });
});

const pay = asyncHandler(async (req, res) => {
  const { period, hourlyRate } = await loadPeriod(req.params.start);
  if (period.end >= today()) throw new ApiError('This pay period has not ended yet.', 409);
  const user = await User.findOne({ _id: req.body.userId, role: 'user' });
  if (!user) throw new ApiError('Rater not found.', 404);
  if (await Payout.exists({ user: user._id, periodStart: period.start })) {
    throw new ApiError('This period is already paid.', 409);
  }
  const logs = await TimeLog.find({ worker: user._id, date: { $gte: period.start, $lte: period.end } });
  const totals = summarise(logs, hourlyRate);
  if (totals.pendingCount) throw new ApiError('Approve or reject the pending entries first.', 409);

  // Claim the bonuses first so two payments can never include the same one.
  const payoutId = new mongoose.Types.ObjectId();
  await Bonus.updateMany(
    { user: user._id, status: 'pending' },
    { status: 'merged', mergedIntoPayment: payoutId, mergedAt: new Date() },
  );
  const release = () =>
    Bonus.updateMany({ mergedIntoPayment: payoutId }, { status: 'pending', mergedIntoPayment: null, mergedAt: null });

  try {
    const claimed = await Bonus.find({ mergedIntoPayment: payoutId });
    const bonus = money(claimed.reduce((s, b) => s + b.amount, 0));
    const total = money(totals.base + bonus);
    if (total <= 0) throw new ApiError('There is nothing to pay for this period.', 400);
    const payout = await Payout.create({
      _id: payoutId,
      user: user._id,
      periodStart: period.start,
      periodEnd: period.end,
      hours: totals.hours,
      avgQuality: totals.avgQuality,
      hourlyRate,
      base: totals.base,
      bonus,
      bonusReason: claimed.map((b) => b.reason).join('; '),
      total,
      reference: String(req.body.reference || '').slice(0, 100),
      paidBy: req.user._id,
    });
    res.status(201).json({ success: true, data: payout });
  } catch (error) {
    await release();
    if (error.code === 11000) throw new ApiError('This period is already paid.', 409);
    throw error;
  }
});

const addBonus = asyncHandler(async (req, res) => {
  const amount = money(Number(req.body.amount));
  const reason = String(req.body.reason || '').trim();
  if (!(amount > 0) || !reason) throw new ApiError('Enter an amount above zero and a reason.', 400);
  const user = await User.findOne({ _id: req.body.userId, role: 'user' });
  if (!user) throw new ApiError('Rater not found.', 404);
  const bonus = await Bonus.create({ user: user._id, amount, reason, createdBy: req.user._id });
  res.status(201).json({ success: true, data: bonus });
});

const resetBonuses = asyncHandler(async (req, res) => {
  await Bonus.updateMany({ user: req.params.userId, status: 'pending' }, { status: 'reset' });
  res.json({ success: true });
});

module.exports = { listRaters, setAccess, overview, listLogs, vetLog, readSettings, saveSchedule, setRate, payroll, pay, addBonus, resetBonuses };