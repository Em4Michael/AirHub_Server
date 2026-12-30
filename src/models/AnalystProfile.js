const mongoose = require('mongoose');

/**
 * AnalystProfile
 *
 * Each profile represents a claimable client account in the Online Data
 * Analyst role. Unlike the existing Profile model there is no default/second
 * worker — instead an admin-curated workerPool controls who is eligible.
 *
 * Claim lifecycle:
 *   available → claimed (currentHolder set) → available (holder returned slot)
 *
 * CHANGE: maxClaimHours removed. The hour cap is now a single global value
 * on AnalystSettings, controlled only by superadmin, applied per account
 * per calendar day (see AnalystSettings.js + returnProfile in the controller).
 *
 * CHANGE: added optional account-detail fields (accountName, loginDetails,
 * loginMethod) so admins can store login/access info for the account itself,
 * separate from accountBearerName (the person the account is registered to).
 */
const analystProfileSchema = new mongoose.Schema(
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
    email: {
      type:      String,
      lowercase: true,
      trim:      true,
    },
    state:   { type: String, trim: true },
    country: { type: String, trim: true },

    // ── Optional account access details ─────────────────────────────────────
    /** Display name of the account itself (e.g. platform username), if different from accountBearerName */
    accountName: {
      type: String,
      trim: true,
    },
    /** Free-text login credentials/notes — e.g. username, password, PIN. Store with care. */
    loginDetails: {
      type: String,
      trim: true,
    },
    /** How the account is accessed — e.g. "Email + Password", "Google SSO", "2FA via SMS" */
    loginMethod: {
      type: String,
      trim: true,
    },

    // ── Worker pool ─────────────────────────────────────────────────────────
    /**
     * Users who have been granted the analyst badge and are eligible to
     * claim this profile. Managed by admin.
     */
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

    // ── Admin earnings config (mirrors Profile model) ───────────────────────
    adminCutPercentage: {
      type:    Number,
      default: null,
      min:     0,
      max:     100,
    },
    isTerminated: {
      type:    Boolean,
      default: false,
    },

    isActive: {
      type:    Boolean,
      default: true,
    },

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

analystProfileSchema.index({ isActive: 1 });
analystProfileSchema.index({ currentHolder: 1 });
analystProfileSchema.index({ workerPool: 1 });

/** True when no one currently holds this profile */
analystProfileSchema.virtual('isAvailable').get(function () {
  return !this.currentHolder && this.isActive && !this.isTerminated;
});

module.exports = mongoose.model('AnalystProfile', analystProfileSchema);