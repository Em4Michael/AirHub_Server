const mongoose = require('mongoose');

/**
 * TranscriptionProfile
 *
 * Each profile is a claimable client account in the Transcription Analyst
 * role. Identical structure to AnalystProfile except:
 *  - No maxClaimHours (cap is global via TranscriptionSettings.maxTasksPerDay)
 *  - Stores optional account-access details (accountName, loginDetails, loginMethod)
 *
 * Claim lifecycle: available → claimed (currentHolder set) → available (returned)
 */
const transcriptionProfileSchema = new mongoose.Schema(
  {
    // ── Identity ────────────────────────────────────────────────────────────
    name: {
      type:     String,
      required: [true, 'Profile name is required'],
      trim:     true,
    },
    description: {
      type: String,
      trim: true,
    },
    accountBearerName: {
      type:     String,
      required: [true, 'Account bearer name is required'],
      trim:     true,
    },
    email:   { type: String, lowercase: true, trim: true },
    state:   { type: String, trim: true },
    country: { type: String, trim: true },

    // ── Optional account access details ─────────────────────────────────────
    accountName:  { type: String, trim: true },
    loginDetails: { type: String, trim: true },
    loginMethod:  { type: String, trim: true },

    // ── Worker pool ─────────────────────────────────────────────────────────
    workerPool: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref:  'User',
      },
    ],

    // ── Claim state ─────────────────────────────────────────────────────────
    currentHolder: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     'User',
      default: null,
    },
    claimedAt: {
      type:    Date,
      default: null,
    },

    // ── Admin config ─────────────────────────────────────────────────────────
    adminCutPercentage: {
      type:    Number,
      default: null,
      min:     0,
      max:     100,
    },
    isTerminated: { type: Boolean, default: false },
    isActive:     { type: Boolean, default: true  },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref:  'User',
    },
  },
  {
    timestamps: true,
    toJSON:     { virtuals: true },
    toObject:   { virtuals: true },
  }
);

transcriptionProfileSchema.index({ isActive: 1 });
transcriptionProfileSchema.index({ currentHolder: 1 });
transcriptionProfileSchema.index({ workerPool: 1 });

transcriptionProfileSchema.virtual('isAvailable').get(function () {
  return !this.currentHolder && this.isActive && !this.isTerminated;
});

module.exports = mongoose.model('TranscriptionProfile', transcriptionProfileSchema);
