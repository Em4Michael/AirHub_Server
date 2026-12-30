const TimeLog = require('../models/RaterTimeLog');
const PaySettings = require('../models/RaterPaySettings');
const Payout = require('../models/RaterPayout');
const Bonus = require('../models/RaterBonus');
const Profile = require('../models/RaterProfile');
const { asyncHandler, ApiError } = require('../middleware/errorHandler');
const { isDateString, periodFor, addDays, weekStart, today } = require('../lib/period');
const { rateFor, summarise, money } = require('../lib/pay');

const getSettings = async () => {
  const settings = await PaySettings.findById('pay');
  if (!settings) throw new ApiError('The super admin has not set up the pay schedule yet.', 409);
  return settings;
};

/** Refuse changes to a period that has already been paid to this rater. */
const assertOpen = async (settings, userId, date) => {
  const period = periodFor(settings.anchorDate, date);
  if (!period) throw new ApiError(`Dates before ${settings.anchorDate} are outside the pay schedule.`, 400);
  if (await Payout.exists({ user: userId, periodStart: period.start })) {
    throw new ApiError('That pay period has already been paid.', 409);
  }
  return period;
};

const summary = asyncHandler(async (req, res) => {
  const settings = await getSettings();
  const now = today();
  const date = isDateString(req.query.date) ? req.query.date : now;
  const period = periodFor(settings.anchorDate, date);
  if (!period) return res.json({ success: true, data: { period: null, anchorDate: settings.anchorDate, today: now, logs: [] } });

  const [logs, payout, bonuses] = await Promise.all([
    TimeLog.find({ worker: req.user._id, date: { $gte: period.start, $lte: period.end } }).sort({ date: -1 }),
    Payout.findOne({ user: req.user._id, periodStart: period.start }),
    Bonus.find({ user: req.user._id, status: 'pending' }),
  ]);
  const hourlyRate = payout ? payout.hourlyRate : rateFor(settings.rates, period.start);

  const profile = await Profile.findOne({ holder: req.user._id, active: true }).select('label');

  res.json({
    success: true,
    data: {
      profile: profile?.label || null,
      today: now,
      anchorDate: settings.anchorDate,
      period,
      previousDate: periodFor(settings.anchorDate, addDays(period.start, -1))?.start || null,
      hourlyRate,
      totals: summarise(logs, hourlyRate),
      pendingBonus: money(bonuses.reduce((s, b) => s + b.amount, 0)),
      payout,
      logs,
    },
  });
});

/** Time is entered once a week. Any date is stored as that week's Sunday. */
const validateLog = ({ date, hours, quality }) => {
  if (!isDateString(date)) throw new ApiError('Pick a week.', 400);
  const week = weekStart(date);
  if (week > today()) throw new ApiError('You cannot log a future week.', 400);
  const h = Number(hours);
  const q = Number(quality);
  if (hours === '' || !(h >= 0 && h <= 168)) throw new ApiError('Weekly hours must be between 0 and 168.', 400);
  if (quality === '' || !(q >= 0 && q <= 100)) throw new ApiError('Quality must be between 0 and 100.', 400);
  return { date: week, hours: money(h), quality: money(q) };
};

const createLog = asyncHandler(async (req, res) => {
  if (!(await Profile.exists({ holder: req.user._id, active: true }))) {
    throw new ApiError('You need an assigned profile before you can enter time. Ask the super admin.', 403);
  }
  const fields = validateLog(req.body);
  await assertOpen(await getSettings(), req.user._id, fields.date);
  const thatWeek = { $gte: fields.date, $lte: addDays(fields.date, 6) };
  if (await TimeLog.exists({ worker: req.user._id, date: thatWeek })) {
    throw new ApiError('You already entered that week. Delete it first to change it.', 409);
  }
  const log = await TimeLog.create({ ...fields, notes: String(req.body.notes || ''), worker: req.user._id });
  res.status(201).json({ success: true, data: log });
});

const deleteLog = asyncHandler(async (req, res) => {
  const log = await TimeLog.findOne({ _id: req.params.id, worker: req.user._id });
  if (!log) throw new ApiError('Entry not found.', 404);
  if (log.status === 'approved') throw new ApiError('Approved entries can only be changed by an admin.', 409);
  await assertOpen(await getSettings(), req.user._id, log.date);
  await log.deleteOne();
  res.json({ success: true });
});

const myPayouts = asyncHandler(async (req, res) => {
  const payouts = await Payout.find({ user: req.user._id }).sort({ periodStart: -1 }).limit(100);
  res.json({ success: true, data: { payouts } });
});

/**
 * Weekly leaderboard: approved hours x the period's rate, highest first.
 * Same response shape as the main Top Earners page. Admins are not ranked.
 */
const topRaters = asyncHandler(async (req, res) => {
  const settings = await PaySettings.findById('pay');
  const asked = String(req.query.weekStart || '').slice(0, 10);
  const thisWeek = weekStart(today());
  const week = isDateString(asked) ? weekStart(asked) : thisWeek;
  // Noon UTC keeps the calendar day the same in every browser time zone.
  const iso = (d) => `${d}T12:00:00.000Z`;

  const availableWeeks = [];
  for (let w = thisWeek; settings && w >= settings.anchorDate && availableWeeks.length < 26; w = addDays(w, -7)) {
    const year = Number(w.slice(0, 4));
    const weekNumber = Math.floor((Date.parse(`${w}T00:00:00Z`) - Date.UTC(year, 0, 1)) / 604_800_000) + 1;
    availableWeeks.push({ weekStart: iso(w), weekEnd: iso(addDays(w, 6)), weekNumber, year });
  }

  const period = settings && periodFor(settings.anchorDate, week);
  const rate = period ? rateFor(settings.rates, period.start) || 0 : 0;
  const logs = period
    ? await TimeLog.find({ status: 'approved', date: { $gte: week, $lte: addDays(week, 6) } }).populate('worker', 'name role')
    : [];

  const rows = new Map();
  logs.forEach((log) => {
    if (!log.worker || log.worker.role !== 'user') return;
    const id = String(log.worker._id);
    const row = rows.get(id) || { userId: id, name: log.worker.name, hours: 0, entryCount: 0 };
    row.hours += log.adminHours ?? log.hours;
    row.entryCount += 1;
    rows.set(id, row);
  });

  const earners = [...rows.values()]
    .map((row) => ({ ...row, hours: money(row.hours), earnings: money(row.hours * rate) }))
    .sort((a, b) => b.earnings - a.earnings || b.hours - a.hours)
    .map((row, i) => ({ ...row, rank: i + 1, isCurrentUser: row.userId === String(req.user._id) }));

  res.json({
    success: true,
    data: {
      weekStart: iso(week),
      weekEnd: iso(addDays(week, 6)),
      earners,
      currentUserEntry: earners.find((e) => e.isCurrentUser) || null,
      totalWorkers: earners.length,
      availableWeeks,
    },
  });
});

module.exports = { topRaters, getSettings, assertOpen, summary, createLog, deleteLog, myPayouts };