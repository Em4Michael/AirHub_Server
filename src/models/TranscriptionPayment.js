const mongoose = require('mongoose');

/**
 * TranscriptionPayment
 *
 * Weekly equivalent of AnalystPayment for the transcription role.
 * One record per user per ISO week — aggregated from approved
 * TranscriptionSessions. Created/updated via syncForUser().
 *
 * Pay formula: effectiveTasks × (minutesPerTask ÷ 60) × ratePerHour
 */
const transcriptionPaymentSchema = new mongoose.Schema(
  {
    user: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      'User',
      required: true,
      index:    true,
    },

    // ── Period (ISO week) ────────────────────────────────────────────────────
    week:      { type: Number, required: true },  // 1–53
    year:      { type: Number, required: true },
    weekStart: { type: Date,   required: true },  // Monday 00:00 UTC
    weekEnd:   { type: Date,   required: true },  // Sunday 23:59:59 UTC

    // ── Aggregates from approved sessions ────────────────────────────────────
    totalTasks:    { type: Number, default: 0 },
    sessionCount:  { type: Number, default: 0 },

    /** Snapshot of the rate used when earnings were calculated */
    minutesPerTask: { type: Number, required: true },
    ratePerHour:    { type: Number, required: true },

    /** totalTasks × (minutesPerTask ÷ 60) × ratePerHour */
    totalEarnings: { type: Number, default: 0 },

    // ── Status ───────────────────────────────────────────────────────────────
    status: {
      type:    String,
      enum:    ['pending', 'approved', 'paid', 'denied'],
      default: 'pending',
    },
    paid:     { type: Boolean, default: false },
    paidDate: { type: Date },

    // ── Admin audit ──────────────────────────────────────────────────────────
    paidBy:       { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedBy:   { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedAt:   { type: Date },
    deniedBy:     { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    deniedAt:     { type: Date },
    denialReason: { type: String },
    adminNotes:   { type: String },
  },
  { timestamps: true }
);

transcriptionPaymentSchema.index({ user: 1, week: 1, year: 1 }, { unique: true });
transcriptionPaymentSchema.index({ status: 1 });

/**
 * Find or create a payment record for user + week + year.
 * Recalculates totals from approved sessions every time it is called.
 */
transcriptionPaymentSchema.statics.syncForUser = async function (userId, week, year) {
  const TranscriptionSession  = require('./TranscriptionSession');
  const TranscriptionBenchmark = require('./TranscriptionBenchmark');

  // Pull approved sessions for this user in this week
  const sessions = await TranscriptionSession.find({
    worker: userId,
    week,
    year,
    status: 'approved',
  });

  const sessionCount = sessions.length;
  const totalTasks   = sessions.reduce((s, x) => s + (x.effectiveTasks || 0), 0);

  // Use the benchmark that was active for the most recent session, or current
  const bm            = await TranscriptionBenchmark.getCurrent();
  const minutesPerTask = bm?.minutesPerTask || 10;
  const ratePerHour    = bm?.ratePerHour    || 2000;
  const totalEarnings  = Math.round(totalTasks * (minutesPerTask / 60) * ratePerHour);

  // Derive weekStart / weekEnd from year + week number
  // ISO week: week 1 is the week containing the first Thursday of the year.
  const jan4 = new Date(Date.UTC(year, 0, 4)); // Jan 4 is always in week 1
  const weekStartMs =
    Date.UTC(year, 0, 4) +
    (week - 1) * 7 * 86400000 -
    ((jan4.getUTCDay() || 7) - 1) * 86400000;
  const weekStart = new Date(weekStartMs);
  const weekEnd   = new Date(weekStartMs + 6 * 86400000 + 86399999);

  const payment = await this.findOneAndUpdate(
    { user: userId, week, year },
    {
      $set: {
        user: userId, week, year, weekStart, weekEnd,
        totalTasks, sessionCount, minutesPerTask, ratePerHour, totalEarnings,
      },
      $setOnInsert: { status: 'pending', paid: false },
    },
    { upsert: true, new: true }
  );

  return payment;
};

module.exports = mongoose.model('TranscriptionPayment', transcriptionPaymentSchema);
