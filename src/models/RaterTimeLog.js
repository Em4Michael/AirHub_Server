const mongoose = require('mongoose');

const schema = new mongoose.Schema(
  {
    worker: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    date: { type: String, required: true }, // the week's Sunday, YYYY-MM-DD
    hours: { type: Number, required: true, min: 0, max: 168 },
    quality: { type: Number, required: true, min: 0, max: 100 },
    notes: { type: String, maxlength: 500, default: '' },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
    adminHours: { type: Number, min: 0, max: 168 },
    adminQuality: { type: Number, min: 0, max: 100 },
    adminNotes: { type: String, maxlength: 500 },
    vettedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    vettedAt: Date,
  },
  { timestamps: true },
);

schema.index({ worker: 1, date: 1 }, { unique: true });
schema.index({ status: 1, date: 1 });

module.exports = mongoose.model('RaterTimeLog', schema);