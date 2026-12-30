const express = require('express');
const router = express.Router();
const { ermisLogin, ermisVerify, ermisGetUsers, ermisSetAccess } = require('../controllers/ermisController');
const { protect, authorize } = require('../middleware/auth'); // use your existing middleware names

// Public
router.post('/login', ermisLogin);

// Any authenticated user (verify their token + access)
router.get('/verify', protect, ermisVerify);

// Admin/superadmin only
router.get('/admin/users', protect, authorize('admin', 'superadmin'), ermisGetUsers);
router.put('/admin/users/:id/access', protect, authorize('admin', 'superadmin'), ermisSetAccess);

module.exports = router;