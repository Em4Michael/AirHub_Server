const mongoose = require('mongoose');

/**
 * TranscriptionBenchmark
 *
 * Weekly benchmark for the Transcription Analyst role.
 * Admin sets minutesPerTask and ratePerHour. These are independent from
 * the AnalystBenchmark model so neither role's rates affect the other.
 *
 * Pay formula: tasks × minutesPerTask × ratePerHour
 * e.g. 100 tasks × 10 min × ₦2,000/hr = ₦2,000,000
 *
 * Each benchmark covers a Mon–Sun week. Creating a new one deactivates
 * all previous ones (enforced in the controller, same pattern as analyst).
 */
const transcriptionBenchmarkSchema = new mongoose.Schema(
  {
    /**
     * Minutes allocated per transcription task.
     * Default: 10 minutes per task.
     */
    minutesPerTask: {
      type:     Number,
      required: [true, 'Minutes per task is required'],
      min:      [1, 'Minutes per task must be at least 1'],
      default:  10,
    },

    /**
     * Hourly rate applied in the pay formula.
     * Default: ₦2,000/hr.
     */
    ratePerHour: {
      type:     Number,
      required: [true, 'Rate per hour is required'],
      min:      [1, 'Rate per hour must be at least 1'],
      default:  2000,
    },

    /**
     * Week start (Monday 00:00:00 UTC) and end (Sunday 23:59:59 UTC).
     * The controller derives these automatically from a supplied Monday date.
     */
    weekStart: {
      type:     Date,
      required: [true, 'Week start date is required'],
    },
    weekEnd: {
      type:     Date,
      required: [true, 'Week end date is required'],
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

transcriptionBenchmarkSchema.index({ isActive: 1, weekStart: -1 });

/**
 * Get the currently active transcription benchmark.
 * Tries to match by current date first; falls back to most recently
 * created active benchmark so the system always has a rate.
 */
transcriptionBenchmarkSchema.statics.getCurrent = async function () {
  const now = new Date();
  let bm = await this.findOne({
    isActive:  true,
    weekStart: { $lte: now },
    weekEnd:   { $gte: now },
  }).sort({ weekStart: -1 });

  if (!bm) bm = await this.findOne({ isActive: true }).sort({ createdAt: -1 });
  return bm;
};

module.exports = mongoose.model('TranscriptionBenchmark', transcriptionBenchmarkSchema);
