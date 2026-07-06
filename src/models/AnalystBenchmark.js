const mongoose = require('mongoose');

/**
 * AnalystBenchmark
 *
 * Separate from the existing Benchmark model so weekly-worker rates
 * are never affected. Admin creates benchmarks for the analyst role
 * independently with their own payPerHour and active date range.
 */
const analystBenchmarkSchema = new mongoose.Schema(
  {
    payPerHour: {
      type:     Number,
      required: [true, 'Pay per hour is required'],
      min:      [1, 'Pay per hour must be at least 1'],
    },
    startDate: {
      type:     Date,
      required: [true, 'Start date is required'],
    },
    endDate: {
      type:     Date,
      required: [true, 'End date is required'],
    },
    isActive: {
      type:    Boolean,
      default: true,
    },
    notes: {
      type: String,
      trim: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref:  'User',
    },
  },
  { timestamps: true }
);

analystBenchmarkSchema.index({ isActive: 1, startDate: -1 });

/**
 * Get the currently active analyst benchmark.
 * Falls back to the most recently created one if no date match found.
 */
analystBenchmarkSchema.statics.getCurrent = async function () {
  const now = new Date();
  let bm = await this.findOne({
    isActive:  true,
    startDate: { $lte: now },
    endDate:   { $gte: now },
  }).sort({ startDate: -1 });

  if (!bm) bm = await this.findOne({ isActive: true }).sort({ createdAt: -1 });
  return bm;
};

module.exports = mongoose.model('AnalystBenchmark', analystBenchmarkSchema);