const mongoose = require('mongoose');

// Ratings are positions on a scale: 0-8 for Needs Met and Page Quality (the half steps
// count), and -3 (left much better) to 3 (right much better) for side by side.
const result = new mongoose.Schema(
  {
    title: { type: String, required: true, maxlength: 200 },
    url: { type: String, maxlength: 500 },
    snippet: { type: String, maxlength: 1500 },
    note: { type: String, maxlength: 100 },
    needsMet: { type: Number, min: 0, max: 8 },
    pageQuality: { type: Number, min: 0, max: 8 },
  },
  { _id: false },
);

const schema = new mongoose.Schema(
  {
    title: { type: String, required: true, maxlength: 150 },
    type: { type: String, enum: ['needs_met', 'page_quality', 'side_by_side'], required: true },
    query: { type: String, maxlength: 500 },
    locale: { type: String, maxlength: 60 },
    userLocation: { type: String, maxlength: 120 },
    instructions: { type: String, maxlength: 3000 },
    left: [result],
    right: [result],
    finalAnswer: { type: Number, min: -3, max: 3 },
    explanation: { type: String, maxlength: 5000 },
    published: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

module.exports = mongoose.model('RaterQuiz', schema);