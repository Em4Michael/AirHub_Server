const mongoose = require('mongoose');

const rating = new mongoose.Schema(
  { needsMet: Number, pageQuality: Number, reason: { type: String, maxlength: 2000 } },
  { _id: false },
);

const schema = new mongoose.Schema(
  {
    quiz: { type: mongoose.Schema.Types.ObjectId, ref: 'RaterQuiz', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    left: [rating],
    right: [rating],
    final: Number,
    finalReason: { type: String, maxlength: 2000 },
    score: { exact: Number, close: Number, total: Number },
  },
  { timestamps: true },
);

schema.index({ quiz: 1, user: 1 }, { unique: true }); // one attempt each

module.exports = mongoose.model('RaterQuizAnswer', schema);