const mongoose = require('mongoose');

// Single document, written only by the super admin.
const schema = new mongoose.Schema(
  {
    _id: { type: String, default: 'pay' },
    anchorDate: { type: String, required: true }, // Sunday that starts the first period
    rates: [
      {
        _id: false,
        effectiveFrom: { type: String, required: true }, // a period start
        hourlyRate: { type: Number, required: true, min: 0.01 },
        setBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      },
    ],
  },
  { timestamps: true },
);

module.exports = mongoose.model('RaterPaySettings', schema);
