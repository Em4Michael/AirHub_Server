const Profile = require('../models/RaterProfile');
const Income = require('../models/RaterIncome');
const PaySettings = require('../models/RaterPaySettings');
const User = require('../models/User');
const { asyncHandler, ApiError } = require('../middleware/errorHandler');
const { periodFor, listPeriods, today, isDateString } = require('../lib/period');
const { money } = require('../lib/pay');
const { FEE_PERCENT, ledger, totalsOf } = require('../lib/partner');

const clean = (value, max) => String(value ?? '').trim().slice(0, max);

async function parsePartners(list) {
  if (!Array.isArray(list)) return [];
  const partners = list.map((p) => ({ user: String(p?.user || ''), percent: Number(p?.percent) }));
  if (partners.some((p) => !(p.percent > 0 && p.percent <= 100))) throw new ApiError('Each partner needs a percentage above 0.', 400);
  if (partners.reduce((s, p) => s + p.percent, 0) > 100) throw new ApiError('Partner percentages cannot add up to more than 100.', 400);
  const ids = partners.map((p) => p.user);
  if (new Set(ids).size !== ids.length) throw new ApiError('A partner is listed twice.', 400);
  if (ids.length && (await User.countDocuments({ _id: { $in: ids }, partnerBadge: true })) !== ids.length) {
    throw new ApiError('Give the partner badge before adding someone as a partner.', 400);
  }
  return partners;
}

// ── Partner ─────────────────────────────────────────────────────────────────
const mine = asyncHandler(async (req, res) => {
  if (!req.user.partnerBadge) throw new ApiError('You do not have partner access.', 403);
  const me = String(req.user._id);
  const rows = (await ledger({ 'partners.user': req.user._id })).map(({ shares, partnerTotal, adminEarnings, reference, ...row }) => {
    // A partner sees their own share, not other partners' or the admin's.
    const own = shares.find((s) => String(s.user) === me);
    return { ...row, percent: own.percent, share: own.amount };
  });
  res.json({ success: true, data: { total: money(rows.reduce((s, r) => s + r.share, 0)), rows } });
});

// ── Admin (read) ────────────────────────────────────────────────────────────
const profiles = asyncHandler(async (req, res) => {
  const [list, rows, settings] = await Promise.all([
    Profile.find().sort({ label: 1 }).populate('holder', 'name email').populate('partners.user', 'name email').lean(),
    ledger(),
    PaySettings.findById('pay'),
  ]);
  const periods = settings ? listPeriods(settings.anchorDate, today()) : [];
  res.json({ success: true, data: { profiles: list, rows, totals: totalsOf(rows), periods, feePercent: FEE_PERCENT } });
});

// ── Super admin ─────────────────────────────────────────────────────────────
const people = asyncHandler(async (req, res) => {
  const users = await User.find({ role: 'user' }).select('name email usraterBadge partnerBadge').sort({ name: 1 }).allowDiskUse(true);
  res.json({ success: true, data: users });
});

const setPartnerBadge = (granted) =>
  asyncHandler(async (req, res) => {
    const user = await User.findOneAndUpdate(
      { _id: req.params.userId, role: 'user' },
      { partnerBadge: granted },
      { returnDocument: 'after' },
    );
    if (!user) throw new ApiError('User not found.', 404);
    // Removed partners earn nothing from new records. Past records are kept.
    if (!granted) await Profile.updateMany({}, { $pull: { partners: { user: user._id } } });
    res.json({ success: true });
  });

const createProfile = asyncHandler(async (req, res) => {
  if (req.body.confirmed !== true) {
    throw new ApiError("Confirm that this is the rater's own account and that they agree to the partner shares.", 400);
  }
  const holder = await User.findOne({ _id: req.body.holder, role: 'user', usraterBadge: true });
  if (!holder) throw new ApiError('Choose an approved US rater.', 400);
  if (await Profile.exists({ holder: holder._id })) throw new ApiError('That rater already has a profile.', 409);
  const profile = await Profile.create({
    holder: holder._id,
    label: clean(req.body.label, 100) || holder.name,
    partners: await parsePartners(req.body.partners),
  });
  res.status(201).json({ success: true, data: profile });
});

const updateProfile = asyncHandler(async (req, res) => {
  const profile = await Profile.findById(req.params.id);
  if (!profile) throw new ApiError('Profile not found.', 404);
  if (req.body.label !== undefined) profile.label = clean(req.body.label, 100) || profile.label;
  if (req.body.active !== undefined) profile.active = req.body.active === true;
  if (req.body.partners !== undefined) profile.partners = await parsePartners(req.body.partners);
  await profile.save();
  res.json({ success: true, data: profile });
});

/** Records (or corrects) the money received for a profile in a pay period. */
const saveIncome = asyncHandler(async (req, res) => {
  const profile = await Profile.findById(req.params.id);
  if (!profile) throw new ApiError('Profile not found.', 404);
  const settings = await PaySettings.findById('pay');
  if (!settings) throw new ApiError('Set up the pay schedule first.', 409);
  const { periodStart } = req.body;
  const period = isDateString(periodStart) && periodStart <= today() ? periodFor(settings.anchorDate, periodStart) : null;
  if (!period || period.start !== periodStart) throw new ApiError('Choose a pay period.', 400);
  const amount = Number(req.body.amount);
  if (!(amount > 0 && amount <= 1e10)) throw new ApiError('Enter the amount received.', 400);

  // A correction changes the amount but keeps the shares agreed when first recorded.
  await Income.findOneAndUpdate(
    { profile: profile._id, periodStart },
    {
      $set: { amount: money(amount), reference: clean(req.body.reference, 200) },
      $setOnInsert: { periodEnd: period.end, feePercent: FEE_PERCENT, partners: profile.partners.map((p) => ({ user: p.user, percent: p.percent })) },
    },
    { upsert: true, runValidators: true },
  );
  res.status(201).json({ success: true });
});

const removeIncome = asyncHandler(async (req, res) => {
  if (!(await Income.findByIdAndDelete(req.params.id))) throw new ApiError('Record not found.', 404);
  res.json({ success: true });
});

module.exports = { mine, profiles, people, setPartnerBadge, createProfile, updateProfile, saveIncome, removeIncome };