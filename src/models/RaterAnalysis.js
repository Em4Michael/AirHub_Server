const mongoose = require('mongoose');

// Screenshots are sent to the AI provider but never stored here.
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    mode: { type: String, enum: ['needs_met', 'page_quality', 'both'], required: true },
    query: String,
    url: String,
    locale: String,
    userLocation: String,
    resultType: String,
    text: String,
    hadImage: Boolean,
    status: { type: String, enum: ['running', 'done', 'failed'], default: 'running' },
    report: String,
    sources: [{ _id: false, url: String, title: String }],
    usage: { inputTokens: Number, outputTokens: Number, searches: Number },
  },
  { timestamps: true },
);

schema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model('RaterAnalysis', schema);
