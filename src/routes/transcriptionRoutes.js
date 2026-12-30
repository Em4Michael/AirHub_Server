const express = require('express');
const router  = express.Router();

const {
  // Settings (superadmin)
  getTranscriptionSettings,
  updateTranscriptionSettings,
  // Benchmarks
  createTranscriptionBenchmark,
  getTranscriptionBenchmarks,
  updateTranscriptionBenchmark,
  // Profiles (admin CRUD)
  createTranscriptionProfile,
  getAllTranscriptionProfiles,
  getTranscriptionProfileById,
  updateTranscriptionProfile,
  deleteTranscriptionProfile,
  addWorkerToPool,
  removeWorkerFromPool,
  // User badges (admin)
  grantTranscriptionBadge,
  revokeTranscriptionBadge,
  getTranscriptionUsers,
  // Claim / return (user)
  claimProfile,
  returnProfile,
  forceReturnProfile,
  // Sessions (admin)
  getAllSessions,
  approveSession,
  rejectSession,
  // Payments (admin)
  getTranscriptionPayments,
  markTranscriptionPaymentPaid,
  approveTranscriptionPayment,
  // Accounts list + stats (admin)
  getAllAccountsList,
  getAccountStats,
  getTranscriptionProduction,
  // Shared (user + admin)
  getPublicTranscriptionProfiles,
  getMySessions,
  getMyTranscriptionPayments,
  getTranscriptionTopEarners,
  getTranscriptionDashboard,
} = require('../controllers/transcriptionController');

const { protect, authorize } = require('../middleware/auth');

// ─── All routes require auth ─────────────────────────────────────────────────
router.use(protect);

// ─────────────────────────────────────────────────────────────────────────────
// SHARED ROUTES (user + admin)
// ─────────────────────────────────────────────────────────────────────────────

router.get('/profiles',    getPublicTranscriptionProfiles);
router.get('/my-sessions', getMySessions);
router.get('/my-payments', getMyTranscriptionPayments);
router.get('/top-earners', getTranscriptionTopEarners);
router.get('/dashboard',   getTranscriptionDashboard);

// Claim a profile
router.post('/profiles/:id/claim', claimProfile);

// Return a profile — body: { tasks: number, notes?: string }
router.post('/sessions/:sessionId/return', returnProfile);

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN ROUTES
// ─────────────────────────────────────────────────────────────────────────────

router.use(authorize('admin', 'superadmin'));

// ── Settings (read: admin, write: superadmin only — enforced in handler) ──────
router.get('/admin/settings', getTranscriptionSettings);
router.put('/admin/settings', updateTranscriptionSettings);

// ── Benchmarks ────────────────────────────────────────────────────────────────
router.post('/benchmarks',    createTranscriptionBenchmark);
router.get('/benchmarks',     getTranscriptionBenchmarks);
router.put('/benchmarks/:id', updateTranscriptionBenchmark);

// ── Profile management ────────────────────────────────────────────────────────
router.post('/admin/profiles',                    createTranscriptionProfile);
router.get('/admin/profiles',                     getAllTranscriptionProfiles);
router.get('/admin/profiles/:id',                 getTranscriptionProfileById);
router.put('/admin/profiles/:id',                 updateTranscriptionProfile);
router.delete('/admin/profiles/:id',              deleteTranscriptionProfile);
router.post('/admin/profiles/:id/pool',           addWorkerToPool);
router.delete('/admin/profiles/:id/pool/:userId', removeWorkerFromPool);

// Superadmin-only force-return (enforced inside handler)
router.post('/admin/profiles/:id/force-return', forceReturnProfile);

// ── Accounts list + per-account stats ─────────────────────────────────────────
router.get('/admin/accounts',           getAllAccountsList);
router.get('/admin/accounts/:id/stats', getAccountStats);
router.get('/admin/production',         getTranscriptionProduction);

// ── User badge management ─────────────────────────────────────────────────────
router.get('/admin/users',                          getTranscriptionUsers);
router.post('/admin/users/:userId/badge',           grantTranscriptionBadge);
router.delete('/admin/users/:userId/badge',         revokeTranscriptionBadge);

// ── Session management ────────────────────────────────────────────────────────
router.get('/admin/sessions',              getAllSessions);
router.put('/admin/sessions/:id/approve',  approveSession);
router.put('/admin/sessions/:id/reject',   rejectSession);

// ── Payment management ────────────────────────────────────────────────────────
router.get('/admin/payments',              getTranscriptionPayments);
router.post('/admin/payments/mark-paid',   markTranscriptionPaymentPaid);
router.put('/admin/payments/:id/approve',  approveTranscriptionPayment);

module.exports = router;
