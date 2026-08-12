const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { asyncHandler, ApiError } = require('../middleware/errorHandler');

// POST /api/ermis/login
const ermisLogin = asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  const user = await User.findOne({ email }).select('+password');
  if (!user) throw new ApiError('Invalid email or password', 401);
  if (!user.isApproved) throw new ApiError('Account pending approval', 403);
  if (!user.isActive) throw new ApiError('Account deactivated', 403);

  const isMatch = await user.matchPassword(password);
  if (!isMatch) throw new ApiError('Invalid email or password', 401);

  // Admins and superadmins always get in
  const isAdmin = user.role === 'admin' || user.role === 'superadmin';

  if (!isAdmin) {
    if (user.ermisAccess === 'revoked') {
      throw new ApiError('You do not have access to this tool. Contact your admin.', 403);
    }
    if (user.ermisAccess === 'paused') {
      throw new ApiError('Your access to this tool is temporarily paused.', 403);
    }
    if (user.ermisAccess !== 'granted') {
      throw new ApiError('You do not have access to this tool.', 403);
    }
  }

  const token = user.generateAuthToken();

  res.json({
    success: true,
    data: {
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        ermisAccess: user.ermisAccess,
      },
    },
  });
});

// GET /api/ermis/verify
const ermisVerify = asyncHandler(async (req, res) => {
  // req.user is set by your existing protect middleware
  const user = await User.findById(req.user._id).select('name email role ermisAccess isActive isApproved');
  if (!user) throw new ApiError('User not found', 404);

  const isAdmin = user.role === 'admin' || user.role === 'superadmin';

  if (!isAdmin && user.ermisAccess !== 'granted') {
    throw new ApiError('Access denied', 403);
  }

  res.json({
    success: true,
    data: {
      id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      ermisAccess: user.ermisAccess,
    },
  });
});

// GET /api/ermis/admin/users  — list all users with ermisAccess status
const ermisGetUsers = asyncHandler(async (req, res) => {
  const users = await User.find({ role: 'user' })
    .select('name email ermisAccess isApproved status createdAt')
    .sort({ name: 1 })
    .lean();

  res.json({ success: true, data: users });
});

// PUT /api/ermis/admin/users/:id/access  — grant/revoke/pause
const ermisSetAccess = asyncHandler(async (req, res) => {
  const { access } = req.body; // 'granted' | 'revoked' | 'paused'

  if (!['granted', 'revoked', 'paused'].includes(access)) {
    throw new ApiError('access must be granted, revoked, or paused', 400);
  }

  const user = await User.findById(req.params.id);
  if (!user) throw new ApiError('User not found', 404);
  if (user.role !== 'user') throw new ApiError('Can only manage access for regular users', 400);

  user.ermisAccess = access;
  await user.save();

  res.json({
    success: true,
    message: `Access ${access} for ${user.name}`,
    data: { id: user._id, name: user.name, ermisAccess: user.ermisAccess },
  });
});

module.exports = { ermisLogin, ermisVerify, ermisGetUsers, ermisSetAccess };