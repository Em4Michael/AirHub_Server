const mongoose = require('mongoose');

/**
 * TranscriptionSettings
 *
 * Singleton document holding global transcription-role settings.
 * Only superadmin can change these. Mirrors AnalystSettings but uses
 * a task count cap (maxTasksPerDay) instead of an hours cap.
 *
 * maxTasksPerDay: the maximum number of tasks that may be submitted
 * against a single profile in one calendar day, summed across all
 * workers who touch it that day. Enforced in returnProfile.
 */
const transcriptionSettingsSchema = new mongoose.Schema(
  {
    maxTasksPerDay: {
      type:     Number,
      required: true,
      default:  500,
      min:      [1, 'maxTasksPerDay must be at least 1'],
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref:  'User',
    },
  },
  { timestamps: true }
);

transcriptionSettingsSchema.statics.getSingleton = async function () {
  let doc = await this.findOne();
  if (!doc) doc = await this.create({});
  return doc;
};

module.exports = mongoose.model('TranscriptionSettings', transcriptionSettingsSchema);
