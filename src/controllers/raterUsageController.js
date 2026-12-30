// Practice usage for the super admin. Counts only: no queries, text or reports are returned.
const Analysis = require('../models/RaterAnalysis');
const User = require('../models/User');
const { asyncHandler } = require('../middleware/errorHandler');
const { today, addDays } = require('../lib/period');

const RANGES = [7, 30, 90];
const sum = (field) => ({ $sum: { $ifNull: [field, 0] } });
const countIf = (field, value) => ({ $sum: { $cond: [{ $eq: [field, value] }, 1, 0] } });

const COUNTS = {
  runs: { $sum: 1 },
  done: countIf('$status', 'done'),
  failed: countIf('$status', 'failed'),
  needsMet: countIf('$mode', 'needs_met'),
  pageQuality: countIf('$mode', 'page_quality'),
  both: countIf('$mode', 'both'),
  images: countIf('$hadImage', true),
  inputTokens: sum('$usage.inputTokens'),
  outputTokens: sum('$usage.outputTokens'),
  searches: sum('$usage.searches'),
  lastUsed: { $max: '$createdAt' },
};

const ZERO = Object.fromEntries(Object.keys(COUNTS).map((key) => [key, key === 'lastUsed' ? null : 0]));

const usage = asyncHandler(async (req, res) => {
  const days = RANGES.includes(Number(req.query.days)) ? Number(req.query.days) : 30;
  const timezone = process.env.PAY_TIMEZONE || 'America/New_York';
  const last = today();
  const first = addDays(last, 1 - days);
  const day = { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone } };

  const [result] = await Analysis.aggregate([
    // A day of slack for time zones; the exact cut is made on the local date.
    { $match: { createdAt: { $gte: new Date(`${addDays(first, -1)}T00:00:00Z`) } } },
    { $addFields: { day } },
    { $match: { day: { $gte: first } } },
    {
      $facet: {
        totals: [{ $group: { _id: null, ...COUNTS } }],
        daily: [{ $group: { _id: '$day', ...COUNTS } }],
        users: [{ $group: { _id: '$user', ...COUNTS } }],
      },
    },
  ]);

  const byDay = new Map(result.daily.map((d) => [d._id, d]));
  const daily = Array.from({ length: days }, (_, i) => {
    const date = addDays(first, i);
    const found = byDay.get(date);
    return { date, done: found?.done || 0, failed: found?.failed || 0 };
  });

  // Everyone with access is listed, including those who have not used it, plus anyone who has.
  const byUser = new Map(result.users.map((u) => [String(u._id), u]));
  const people = await User.find({ $or: [{ usraterBadge: true }, { _id: { $in: result.users.map((u) => u._id) } }] })
    .select('name email role')
    .lean();
  const users = people
    .map((p) => {
      const { _id, ...counts } = byUser.get(String(p._id)) || ZERO;
      return { user: { _id: p._id, name: p.name, email: p.email, role: p.role }, ...ZERO, ...counts };
    })
    .sort((a, b) => b.runs - a.runs || a.user.name.localeCompare(b.user.name));

  const { _id, ...totals } = result.totals[0] || ZERO;
  res.json({
    success: true,
    data: { days, from: first, to: last, totals: { ...ZERO, ...totals }, activeUsers: result.users.length, daily, users },
  });
});

module.exports = { usage };