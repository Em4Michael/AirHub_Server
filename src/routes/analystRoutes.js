const express = require('express');
const router  = express.Router();

const {
  // Settings (superadmin)
  getAnalystSettings,
  updateAnalystSettings,
  // Benchmarks
  createAnalystBenchmark,
  getAnalystBenchmarks,
  updateAnalystBenchmark,
  // Profiles (admin)
  createAnalystProfile,
  getAllAnalystProfiles,
  getAnalystProfileById,
  updateAnalystProfile,
  deleteAnalystProfile,
  addWorkerToPool,
  removeWorkerFromPool,
  // User badges (admin)
  grantAnalystBadge,
  revokeAnalystBadge,
  getAnalystUsers,
  // Claim / return (user)
  claimProfile,
  returnProfile,
  forceReturnProfile,
  // Sessions (admin)
  getAllSessions,
  approveSession,
  rejectSession,
  // Payments (admin)
  getAnalystPayments,
  markAnalystPaymentPaid,
  approveAnalystPayment,
  // Accounts list + stats (admin)
  getAllAccountsList,
  getAccountStats,
  // Shared (user + admin)
  getPublicAnalystProfiles,
  getMySessions,
  getMyAnalystPayments,
  getAnalystTopEarners,
  getAnalystDashboard,
  getAnalystProduction,
} = require('../controllers/analystController');

const { protect, authorize } = require('../middleware/auth');

// ─── All routes require auth ─────────────────────────────────────────────────
router.use(protect);

// ─────────────────────────────────────────────────────────────────────────────
// SHARED ROUTES (user + admin)
// ─────────────────────────────────────────────────────────────────────────────

router.get('/profiles',           getPublicAnalystProfiles);
router.get('/my-sessions',        getMySessions);
router.get('/my-payments',        getMyAnalystPayments);
router.get('/top-earners',        getAnalystTopEarners);
router.get('/dashboard',          getAnalystDashboard);

// Claim a profile
router.post('/profiles/:id/claim', claimProfile);

// Return a profile — body is now { hours, notes } instead of clock times
router.post('/sessions/:sessionId/return', returnProfile);

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN ROUTES
// ─────────────────────────────────────────────────────────────────────────────

router.use(authorize('admin', 'superadmin'));

// ── Global settings — read allowed for admin, write is superadmin-only
//    (enforced inside updateAnalystSettings itself) ─────────────────────────
router.get('/admin/settings',   getAnalystSettings);
router.put('/admin/settings',   updateAnalystSettings);

// ── Benchmarks ────────────────────────────────────────────────────────────────
router.post('/benchmarks',      createAnalystBenchmark);
router.get('/benchmarks',       getAnalystBenchmarks);
router.put('/benchmarks/:id',   updateAnalystBenchmark);

// ── Profile management ────────────────────────────────────────────────────────
router.post('/admin/profiles',                    createAnalystProfile);
router.get('/admin/profiles',                     getAllAnalystProfiles);
router.get('/admin/profiles/:id',                 getAnalystProfileById);
router.put('/admin/profiles/:id',                 updateAnalystProfile);
router.delete('/admin/profiles/:id',              deleteAnalystProfile);
router.post('/admin/profiles/:id/pool',           addWorkerToPool);
router.delete('/admin/profiles/:id/pool/:userId', removeWorkerFromPool);

// Superadmin-only: force-return a claimed account (enforced inside the handler)
router.post('/admin/profiles/:id/force-return',   forceReturnProfile);

// ── Accounts list + per-account stats ────────────────────────────────────────
router.get('/admin/accounts',           getAllAccountsList);
router.get('/admin/accounts/:id/stats', getAccountStats);
router.get('/admin/production',          getAnalystProduction); 

// ── User badge management ─────────────────────────────────────────────────────
router.get('/admin/users',                       getAnalystUsers);
router.post('/admin/users/:userId/badge',        grantAnalystBadge);
router.delete('/admin/users/:userId/badge',      revokeAnalystBadge);

// ── Session management ────────────────────────────────────────────────────────
router.get('/admin/sessions',              getAllSessions);
router.put('/admin/sessions/:id/approve',  approveSession);
router.put('/admin/sessions/:id/reject',   rejectSession);

// ── Payment management ────────────────────────────────────────────────────────
router.get('/admin/payments',                    getAnalystPayments);
router.post('/admin/payments/mark-paid',         markAnalystPaymentPaid);
router.put('/admin/payments/:id/approve',        approveAnalystPayment);

module.exports = router;