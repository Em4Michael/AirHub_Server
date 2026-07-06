/**
 * adminEarningsController.js
 *
 * Returns per-worker, per-week fractions needed by the frontend to correctly
 * scale WeeklyPayment.totalEarnings (which already uses benchmark multipliers)
 * by removing the proportion that came from terminated accounts.
 *
 * WHY THIS APPROACH:
 * WeeklyPayment.totalEarnings is calculated by benchmark.calculateEarnings()
 * which applies performance multipliers — we must not recalculate from scratch.
 * Instead we calculate what FRACTION of each worker's hours each week came
 * from terminated accounts, then the frontend scales the payment down by that
 * fraction and applies the weighted active rate.
 *
 * FORMULA:
 *   terminatedFraction = terminatedHours / totalHours  (0–1)
 *   activeEarnings     = payment.totalEarnings × (1 − terminatedFraction)
 *   adminCut           = activeEarnings × weightedActiveRate
 *
 * Place at: controllers/adminEarningsController.js
 * Register:  router.get('/admin-earnings', getAdminEarnings);
 */

const Entry     = require('../models/Entry');
const Profile   = require('../models/Profile');
const Benchmark = require('../models/Benchmark');
const { asyncHandler } = require('../middleware/errorHandler');
const mongoose  = require('mongoose');

const DEFAULT_ADMIN_CUT = 0.25;

const getAdminEarnings = asyncHandler(async (req, res) => {
  // ── 1. Load all profiles → rate map ──────────────────────────────────────
  const profiles = await Profile.find({}, 'adminCutPercentage isTerminated').lean();

  const profileRateMap = new Map(); // profileId → rate (0–1), 0 if terminated
  profiles.forEach((p) => {
    if (p.isTerminated) {
      profileRateMap.set(p._id.toString(), 0);
    } else if (p.adminCutPercentage != null) {
      profileRateMap.set(p._id.toString(), p.adminCutPercentage / 100);
    } else {
      profileRateMap.set(p._id.toString(), DEFAULT_ADMIN_CUT);
    }
  });

  // ── 2. Aggregate entry hours per (worker, profile, weekNumber, year) ──────
  //
  // We need to know, for each worker in each week:
  //   - How many hours came from each profile
  //   - Whether that profile is terminated
  //
  // This lets us compute:
  //   terminatedFraction = sum(hours from terminated profiles) / totalHours
  //   weightedActiveRate = weighted average of non-terminated profile rates

  const rawGroups = await Entry.aggregate([
    { $match: { adminApproved: true } },
    {
      $group: {
        _id: {
          worker:     '$worker',
          profile:    '$profile',
          weekNumber: '$weekNumber',
          year:       '$year',
        },
        hours: { $sum: { $ifNull: ['$adminTime', '$time'] } },
      },
    },
  ]);

  // ── 3. Build per-worker-week summaries ────────────────────────────────────

  // key: `${userId}_${weekNumber}_${year}`
  const workerWeekMap = new Map();

  rawGroups.forEach((g) => {
    const userId    = g._id.worker?.toString();
    const profileId = g._id.profile?.toString();
    const wk        = g._id.weekNumber;
    const yr        = g._id.year;
    const hours     = g.hours || 0;
    const rate      = profileRateMap.get(profileId) ?? DEFAULT_ADMIN_CUT;
    const terminated = rate === 0;

    const key = `${userId}_${wk}_${yr}`;
    if (!workerWeekMap.has(key)) {
      workerWeekMap.set(key, {
        userId,
        weekNumber:       wk,
        year:             yr,
        totalHours:       0,
        terminatedHours:  0,
        // For weighted rate: sum of (hours × rate) for non-terminated profiles
        weightedRateSum:  0,
        activeHours:      0,
      });
    }
    const row = workerWeekMap.get(key);
    row.totalHours += hours;
    if (terminated) {
      row.terminatedHours += hours;
    } else {
      row.activeHours     += hours;
      row.weightedRateSum += hours * rate;
    }
  });

  // ── 4. Compute fractions and weighted rates ───────────────────────────────

  const workerWeekFractions = Array.from(workerWeekMap.values()).map((row) => {
    const terminatedFraction = row.totalHours > 0
      ? row.terminatedHours / row.totalHours
      : 0;

    // Weighted average rate across non-terminated profiles this week
    const activeRate = row.activeHours > 0
      ? row.weightedRateSum / row.activeHours
      : DEFAULT_ADMIN_CUT;

    return {
      userId:              row.userId,
      weekNumber:          row.weekNumber,
      year:                row.year,
      terminatedFraction:  Math.round(terminatedFraction * 10000) / 10000, // 4dp
      activeRate:          Math.round(activeRate * 10000) / 10000,
    };
  });

  res.json({
    success: true,
    data: {
      workerWeekFractions,
      defaultAdminCutPct: DEFAULT_ADMIN_CUT * 100,
    },
  });
});

module.exports = { getAdminEarnings };