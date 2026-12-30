const mongoose = require('mongoose');

// Money received for one profile in one pay period. The partner shares and fee are
// copied here, so changing a profile later does not rewrite past periods.
const schema = new mongoose.Schema(
  {
    profile: { type: mongoose.Schema.Types.ObjectId, ref: 'RaterProfile', required: true },
    periodStart: { type: String, required: true },
    periodEnd: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    feePercent: { type: Number, required: true },
    partners: [{ _id: false, user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, percent: Number }],
    reference: { type: String, maxlength: 200 },
  },
  { timestamps: true },
);

schema.index({ profile: 1, periodStart: 1 }, { unique: true });

module.exports = mongoose.model('RaterIncome', schema);