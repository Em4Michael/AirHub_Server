const mongoose = require('mongoose');

/**
 * AnalystPayment
 *
 * Monthly equivalent of WeeklyPayment for the analyst role.
 * One record per user per month — aggregated from approved AnalystSessions.
 * Created/updated when admin marks a month as paid or generates payment records.
 */
const analystPaymentSchema = new mongoose.Schema(
  {
    user: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      'User',
      required: true,
      index:    true,
    },

    // ── Period ──────────────────────────────────────────────────────────────
    month:      { type: Number, required: true }, // 1–12
    year:       { type: Number, required: true },
    monthStart: { type: Date,   required: true },
    monthEnd:   { type: Date,   required: true },

    // ── Aggregates from approved sessions ───────────────────────────────────
    totalHours:    { type: Number, default: 0 },
    sessionCount:  { type: Number, default: 0 },
    hourlyRate:    { type: Number, required: true },
    totalEarnings: { type: Number, default: 0 },

    // ── Status ──────────────────────────────────────────────────────────────
    status: {
      type:    String,
      enum:    ['pending', 'approved', 'paid', 'denied'],
      default: 'pending',
    },
    paid:     { type: Boolean, default: false },
    paidDate: { type: Date },

    // ── Admin audit ─────────────────────────────────────────────────────────
    paidBy:      { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedBy:  { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedAt:  { type: Date },
    deniedBy:    { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    deniedAt:    { type: Date },
    denialReason:{ type: String },
    adminNotes:  { type: String },
  },
  { timestamps: true }
);

analystPaymentSchema.index({ user: 1, month: 1, year: 1 }, { unique: true });
analystPaymentSchema.index({ status: 1 });

/**
 * Find or create a payment record for user+month+year.
 * Recalculates totals from approved sessions every time it is called.
 */
analystPaymentSchema.statics.syncForUser = async function (userId, month, year) {
  const AnalystSession  = require('./AnalystSession');
  const AnalystBenchmark = require('./AnalystBenchmark');

  const monthStart = new Date(year, month - 1, 1);
  const monthEnd   = new Date(year, month,     0, 23, 59, 59, 999);

  // Sum approved sessions
  const agg = await AnalystSession.aggregate([
    {
      $match: {
        worker:  new mongoose.Types.ObjectId(userId),
        month,
        year,
        status:  'approved',
      },
    },
    {
      $group: {
        _id:          null,
        totalHours:   { $sum: '$effectiveHours' },
        sessionCount: { $sum: 1 },
      },
    },
  ]);

  const { totalHours = 0, sessionCount = 0 } = agg[0] || {};
  const bm         = await AnalystBenchmark.getCurrent();
  const hourlyRate = bm?.payPerHour || 2000;
  const totalEarnings = Math.round(totalHours * hourlyRate * 100) / 100;

  const payment = await this.findOneAndUpdate(
    { user: userId, month, year },
    {
      $set: {
        user: userId, month, year, monthStart, monthEnd,
        totalHours, sessionCount, hourlyRate, totalEarnings,
      },
      $setOnInsert: { status: 'pending', paid: false },
    },
    { upsert: true, new: true }
  );

  return payment;
};

module.exports = mongoose.model('AnalystPayment', analystPaymentSchema);