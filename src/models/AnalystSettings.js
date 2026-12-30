const mongoose = require('mongoose');

/**
 * AnalystSettings
 *
 * Singleton document holding global analyst-role settings controlled only
 * by superadmin. Replaces the old per-profile `maxClaimHours` field on
 * AnalystProfile — there is now exactly one cap that applies to every
 * account: the maximum hours a single account may be worked in one
 * calendar day, summed across every worker who touches it that day.
 */
const analystSettingsSchema = new mongoose.Schema(
  {
    /**
     * Maximum combined hours allowed per account per calendar day.
     * Enforced in returnProfile — the sum of all approved + pending
     * sessions' hours for that profile on that date cannot exceed this.
     */
    maxHoursPerDay: {
      type:     Number,
      required: true,
      default:  8,
      min:      [0.5, 'maxHoursPerDay must be at least 0.5'],
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref:  'User',
    },
  },
  { timestamps: true }
);

/**
 * There should only ever be one settings document. getSingleton() creates
 * it with defaults on first access if it doesn't exist yet.
 */
analystSettingsSchema.statics.getSingleton = async function () {
  let doc = await this.findOne();
  if (!doc) doc = await this.create({});
  return doc;
};

module.exports = mongoose.model('AnalystSettings', analystSettingsSchema);