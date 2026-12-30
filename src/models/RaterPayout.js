const mongoose = require('mongoose');

// Snapshot of what was paid. The unique index makes paying a period twice impossible.
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    periodStart: { type: String, required: true },
    periodEnd: { type: String, required: true },
    hours: Number,
    avgQuality: Number,
    hourlyRate: Number,
    base: Number,
    bonus: Number,
    bonusReason: String,
    total: { type: Number, required: true },
    reference: { type: String, maxlength: 100, default: '' },
    paidBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    paidAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

schema.index({ user: 1, periodStart: 1 }, { unique: true });
schema.index({ periodStart: 1 });

module.exports = mongoose.model('RaterPayout', schema);
