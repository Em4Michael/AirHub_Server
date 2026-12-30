const mongoose = require('mongoose');

/**
 * TranscriptionSession
 *
 * Created when a user claims a transcription profile.
 * Completed when they return it with a task count.
 *
 * Key difference from AnalystSession:
 *  - User submits tasksLogged (integer count) instead of hours.
 *  - Pay = tasksLogged × (minutesPerTask ÷ 60) × ratePerHour (converts minutes to hours first).
 *  - Admin can override with adminTasks.
 *  - effectiveTasks = adminTasks ?? tasksLogged
 *
 * Sessions are weekly (Mon–Sun) not monthly, so week/year/weekStart/weekEnd
 * replace month/year/monthStart/monthEnd.
 */
const transcriptionSessionSchema = new mongoose.Schema(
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
      ref:      'TranscriptionProfile',
      required: true,
      index:    true,
    },

    // ── Claim details ───────────────────────────────────────────────────────
    claimedAt: {
      type:     Date,
      required: true,
      default:  Date.now,
    },

    // ── Return details ──────────────────────────────────────────────────────
    returnedAt:  { type: Date, default: null },

    /**
     * Calendar day (midnight UTC) the tasks count against for the daily cap.
     * Set from returnedAt when the session is closed.
     */
    sessionDate: { type: Date, index: true },

    /**
     * Number of tasks the worker reports completing.
     * This is what the worker types in the return modal (e.g. 100).
     */
    tasksLogged: {
      type:    Number,
      default: 0,
      min:     0,
    },

    /**
     * Admin can override the logged task count.
     */
    adminTasks: {
      type:    Number,
      default: null,
      min:     0,
    },

    /**
     * Tasks used in pay calculations: adminTasks ?? tasksLogged
     */
    effectiveTasks: {
      type:    Number,
      default: 0,
    },

    notes:      { type: String, trim: true },
    adminNotes: { type: String, trim: true },

    // ── Status ──────────────────────────────────────────────────────────────
    status: {
      type:    String,
      enum:    ['active', 'pending', 'approved', 'rejected'],
      default: 'active',
      index:   true,
    },

    // ── Weekly period (Mon–Sun) ─────────────────────────────────────────────
    /**
     * ISO week number within the year (1–53).
     * Used for grouping sessions into leaderboard/payment periods.
     */
    week:       { type: Number },
    year:       { type: Number },
    weekStart:  { type: Date },   // Monday 00:00 UTC
    weekEnd:    { type: Date },   // Sunday 23:59:59 UTC

    // ── Benchmark snapshot (locked at claim time) ───────────────────────────
    minutesPerTask: { type: Number, default: null },
    ratePerHour:    { type: Number, default: null },

    // ── Admin audit ─────────────────────────────────────────────────────────
    approvedBy:      { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedAt:      { type: Date },
    rejectedBy:      { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    rejectedAt:      { type: Date },
    rejectionReason: { type: String, trim: true },
    forceReturnedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    forceReturnedAt: { type: Date },
  },
  {
    timestamps: true,
    toJSON:     { virtuals: true },
    toObject:   { virtuals: true },
  }
);

transcriptionSessionSchema.index({ worker: 1, week: 1, year: 1 });
transcriptionSessionSchema.index({ profile: 1, status: 1 });
transcriptionSessionSchema.index({ profile: 1, sessionDate: 1 });

/**
 * Compute effectiveTasks before every save.
 */
transcriptionSessionSchema.pre('save', function (next) {
  this.effectiveTasks = this.adminTasks != null ? this.adminTasks : this.tasksLogged;
  next();
});

/**
 * Compute week / year / weekStart / weekEnd from claimedAt if not already set.
 * Week starts on Monday (ISO 8601).
 */
transcriptionSessionSchema.pre('save', function (next) {
  if (!this.week || !this.year) {
    const d = this.claimedAt ? new Date(this.claimedAt) : new Date();

    // ISO week number helper
    const tmp = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    tmp.setUTCDate(tmp.getUTCDate() + 4 - (tmp.getUTCDay() || 7));
    const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil(((tmp - yearStart) / 86400000 + 1) / 7);

    this.week = weekNo;
    this.year = d.getFullYear();

    // Monday of this ISO week
    const dayOfWeek = d.getUTCDay() || 7; // Mon=1 … Sun=7
    const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    monday.setUTCDate(monday.getUTCDate() - (dayOfWeek - 1));

    const sunday = new Date(monday);
    sunday.setUTCDate(sunday.getUTCDate() + 6);
    sunday.setUTCHours(23, 59, 59, 999);

    this.weekStart = monday;
    this.weekEnd   = sunday;
  }
  next();
});

/**
 * Computed earnings (not stored — calculated in the controller/payment sync).
 * Formula: effectiveTasks × (minutesPerTask ÷ 60) × ratePerHour
 */
transcriptionSessionSchema.virtual('earnings').get(function () {
  if (this.minutesPerTask == null || this.ratePerHour == null) return 0;
  return Math.round(this.effectiveTasks * (this.minutesPerTask / 60) * this.ratePerHour);
});

module.exports = mongoose.model('TranscriptionSession', transcriptionSessionSchema);
