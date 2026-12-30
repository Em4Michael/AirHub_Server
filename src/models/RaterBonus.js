const mongoose = require('mongoose');

// Kept apart from AirHub's Bonus so a US Rater payment can never absorb a Multimango bonus.
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    amount: { type: Number, required: true, min: 0.01 },
    reason: { type: String, required: true, maxlength: 300 },
    status: { type: String, enum: ['pending', 'merged', 'reset'], default: 'pending' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    mergedIntoPayment: { type: mongoose.Schema.Types.ObjectId, ref: 'RaterPayout', default: null },
    mergedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

schema.index({ user: 1, status: 1 });

module.exports = mongoose.model('RaterBonus', schema);
