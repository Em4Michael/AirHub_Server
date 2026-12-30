const mongoose = require('mongoose');

const share = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    percent: { type: Number, required: true, min: 0, max: 100 },
  },
  { _id: false },
);

// A profile is one rater's own rating account. The holder is set once and never changes.
const schema = new mongoose.Schema(
  {
    holder: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true, immutable: true },
    label: { type: String, required: true, maxlength: 100 },
    partners: [share],
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

module.exports = mongoose.model('RaterProfile', schema);