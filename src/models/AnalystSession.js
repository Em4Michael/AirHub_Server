const mongoose = require('mongoose');

/**
 * AnalystSession
 *
 * Created when a user claims a profile and completed when they return it.
 *
 * CHANGE: the user now enters hours worked directly as a number (e.g. 3.5)
 * instead of clock-in/clock-out time strings. startTimeInput/endTimeInput
 * are kept as optional legacy fields (harmless if unused) in case you still
 * want to capture rough time-of-day context, but they no longer drive the
 * hours calculation — hoursLogged is now set directly from user input.
 *
 * Admin can approve or reject a completed session's hours at any time.
 * Rejected sessions contribute 0 to payment calculations.
 */
const analystSessionSchema = new mongoose.Schema(
  {
    // ── Participants ────────────────────────────────────────────────────────
    worker: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      'User',
      required: true,
      index:    true,
    },
    profile: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      'AnalystProfile',
      required: true,
      index:    true,
    },

    // ── Claim details ───────────────────────────────────────────────────────
    claimedAt: {
      type:     Date,
      required: true,
      default:  Date.now,
    },

    // ── Return details (filled when user returns the slot) ──────────────────
    returnedAt: {
      type:    Date,
      default: null,
    },

    /**
     * Calendar date (midnight UTC) this session's hours count against for
     * the per-account daily cap. Set from returnedAt when the session is
     * returned. Kept separate from claimedAt in case a session spans
     * midnight — the hours are attributed to the day it was returned.
     */
    sessionDate: {
      type:  Date,
      index: true,
    },

    /**
     * LEGACY — optional now. Previously required clock-time strings used to
     * derive hoursLogged. No longer drives calculation; kept only so old
     * records display correctly and in case you want optional context.
     */
    startTimeInput: {
      type: String,
      trim: true,
    },
    endTimeInput: {
      type: String,
      trim: true,
    },

    /**
     * Hours worked, entered directly by the user as a number when
     * returning the slot (e.g. 3.5). This is the primary source of truth
     * now — no longer derived from clock times.
     */
    hoursLogged: {
      type:    Number,
      default: 0,
      min:     0,
    },

    /**
     * Admin can override the logged hours (same pattern as adminTime on Entry).
     */
    adminHours: {
      type:    Number,
      default: null,
      min:     0,
    },

    /** Hours used in payment calculations: adminHours ?? hoursLogged */
    effectiveHours: {
      type:    Number,
      default: 0,
    },

    notes: {
      type: String,
      trim: true,
    },
    adminNotes: {
      type: String,
      trim: true,
    },

    // ── Status ──────────────────────────────────────────────────────────────
    /**
     * active   — profile is currently claimed, not yet returned
     * pending  — returned, awaiting admin review
     * approved — admin approved the hours
     * rejected — admin rejected; contributes 0 to payment
     */
    status: {
      type:    String,
      enum:    ['active', 'pending', 'approved', 'rejected'],
      default: 'active',
      index:   true,
    },

    // ── Monthly period (mirrors weekNumber/year on Entry) ───────────────────
    month:      { type: Number }, // 1–12
    year:       { type: Number },
    monthStart: { type: Date },
    monthEnd:   { type: Date },

    // ── Benchmark snapshot ──────────────────────────────────────────────────
    hourlyRate: {
      type:    Number,
      default: null,
    },

    // ── Admin audit ─────────────────────────────────────────────────────────
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
    rejectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    rejectedAt: { type: Date },
    rejectionReason: { type: String, trim: true },

    /**
     * Set when a superadmin force-returns a claimed profile on a worker's
     * behalf (rather than the worker returning it themselves).
     */
    forceReturnedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    forceReturnedAt: { type: Date },
  },
  {
    timestamps: true,
    toJSON:     { virtuals: true },
    toObject:   { virtuals: true },
  }
);

analystSessionSchema.index({ worker: 1, month: 1, year: 1 });
analystSessionSchema.index({ profile: 1, status: 1 });
analystSessionSchema.index({ profile: 1, sessionDate: 1 });

/**
 * Set effectiveHours before every save.
 */
analystSessionSchema.pre('save', function (next) {
  this.effectiveHours = this.adminHours != null ? this.adminHours : this.hoursLogged;
  next();
});

/**
 * Compute month/year/monthStart/monthEnd from claimedAt if not already set.
 */
analystSessionSchema.pre('save', function (next) {
  if (!this.month || !this.year) {
    const d          = this.claimedAt || new Date();
    this.month       = d.getMonth() + 1;
    this.year        = d.getFullYear();
    this.monthStart  = new Date(this.year, this.month - 1, 1);
    this.monthEnd    = new Date(this.year, this.month, 0, 23, 59, 59, 999);
  }
  next();
});

module.exports = mongoose.model('AnalystSession', analystSessionSchema);