const mongoose         = require('mongoose');
const AnalystProfile   = require('../models/AnalystProfile');
const AnalystSession   = require('../models/AnalystSession');
const AnalystPayment   = require('../models/AnalystPayment');
const AnalystBenchmark = require('../models/AnalystBenchmark');
const AnalystSettings  = require('../models/AnalystSettings');
const User             = require('../models/User');
const { asyncHandler, ApiError } = require('../middleware/errorHandler');

const DEFAULT_ADMIN_CUT = 0.25;
const ANALYST_ADMIN_CUT_RATE = 0.25;
// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────

/** Midnight UTC for the given date — used to key sessions to a calendar day */
function dayKey(date) {
  const d = new Date(date);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Safe day-string 'YYYY-MM-DD'. Returns null for missing/invalid dates. */
function safeDayStr(date) {
  if (!date) return null;
  const d = new Date(date);
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

// ─────────────────────────────────────────────────────────────────────────────
// GLOBAL SETTINGS (superadmin only)
// ─────────────────────────────────────────────────────────────────────────────

const getAnalystSettings = asyncHandler(async (req, res) => {
  const settings = await AnalystSettings.getSingleton();
  res.json({ success: true, data: settings });
});

const updateAnalystSettings = asyncHandler(async (req, res) => {
  if (req.user.role !== 'superadmin')
    throw new ApiError('Only superadmin can change this setting', 403);

  const { maxHoursPerDay } = req.body;
  if (maxHoursPerDay == null || maxHoursPerDay < 0.5)
    throw new ApiError('maxHoursPerDay must be at least 0.5', 400);

  const settings = await AnalystSettings.getSingleton();
  settings.maxHoursPerDay = maxHoursPerDay;
  settings.updatedBy      = req.user._id;
  await settings.save();

  res.json({ success: true, message: 'Analyst settings updated', data: settings });
});

// ─────────────────────────────────────────────────────────────────────────────
// ANALYST BENCHMARK (admin only)
// ─────────────────────────────────────────────────────────────────────────────

const createAnalystBenchmark = asyncHandler(async (req, res) => {
  const { payPerHour, startDate, endDate, notes } = req.body;
  if (!payPerHour || !startDate || !endDate)
    throw new ApiError('payPerHour, startDate and endDate are required', 400);
  if (new Date(endDate) <= new Date(startDate))
    throw new ApiError('endDate must be after startDate', 400);

  await AnalystBenchmark.updateMany({}, { isActive: false });

  const bm = await AnalystBenchmark.create({
    payPerHour, startDate, endDate, notes,
    isActive:  true,
    createdBy: req.user._id,
  });
  res.status(201).json({ success: true, message: 'Analyst benchmark created', data: bm });
});

const getAnalystBenchmarks = asyncHandler(async (req, res) => {
  const bms = await AnalystBenchmark.find()
    .sort({ createdAt: -1 })
    .populate('createdBy', 'name');
  res.json({ success: true, data: bms });
});

const updateAnalystBenchmark = asyncHandler(async (req, res) => {
  const bm = await AnalystBenchmark.findById(req.params.id);
  if (!bm) throw new ApiError('Benchmark not found', 404);
  const allowed = ['payPerHour', 'startDate', 'endDate', 'notes', 'isActive'];
  allowed.forEach(function(f) { if (req.body[f] !== undefined) bm[f] = req.body[f]; });
  await bm.save();
  res.json({ success: true, message: 'Benchmark updated', data: bm });
});

// ─────────────────────────────────────────────────────────────────────────────
// ANALYST PROFILES (admin CRUD)
// ─────────────────────────────────────────────────────────────────────────────

const createAnalystProfile = asyncHandler(async (req, res) => {
  const {
    name, description, accountBearerName, email, state, country,
    accountName, loginDetails, loginMethod,
  } = req.body;
  if (!name || !accountBearerName)
    throw new ApiError('name and accountBearerName are required', 400);

  const profile = await AnalystProfile.create({
    name, description, accountBearerName, email, state, country,
    accountName, loginDetails, loginMethod,
    createdBy: req.user._id,
  });
  res.status(201).json({ success: true, message: 'Analyst profile created', data: profile });
});

const getAllAnalystProfiles = asyncHandler(async (req, res) => {
  const profiles = await AnalystProfile.find()
    .populate('currentHolder', 'name email profilePhoto')
    .populate('workerPool',    'name email analystBadge')
    .sort({ createdAt: -1 });
  res.json({ success: true, data: profiles });
});

const getAnalystProfileById = asyncHandler(async (req, res) => {
  const profile = await AnalystProfile.findById(req.params.id)
    .populate('currentHolder', 'name email profilePhoto')
    .populate('workerPool',    'name email analystBadge')
    .populate('createdBy',     'name');
  if (!profile) throw new ApiError('Analyst profile not found', 404);
  res.json({ success: true, data: profile });
});

const updateAnalystProfile = asyncHandler(async (req, res) => {
  const profile = await AnalystProfile.findById(req.params.id);
  if (!profile) throw new ApiError('Analyst profile not found', 404);
  const allowed = [
    'name','description','accountBearerName','email','state','country',
    'accountName','loginDetails','loginMethod',
    'adminCutPercentage','isTerminated','isActive',
  ];
  allowed.forEach(function(f) { if (req.body[f] !== undefined) profile[f] = req.body[f]; });
  await profile.save();
  res.json({ success: true, message: 'Profile updated', data: profile });
});

const deleteAnalystProfile = asyncHandler(async (req, res) => {
  const profile = await AnalystProfile.findById(req.params.id);
  if (!profile) throw new ApiError('Analyst profile not found', 404);
  if (profile.currentHolder)
    throw new ApiError('Cannot delete a profile that is currently claimed', 400);
  await AnalystProfile.findByIdAndDelete(req.params.id);
  res.json({ success: true, message: 'Profile deleted' });
});

// ── Worker pool management ────────────────────────────────────────────────────

const addWorkerToPool = asyncHandler(async (req, res) => {
  const { userId } = req.body;
  const profile = await AnalystProfile.findById(req.params.id);
  if (!profile) throw new ApiError('Analyst profile not found', 404);

  const user = await User.findById(userId);
  if (!user) throw new ApiError('User not found', 404);
  if (!user.analystBadge)
    throw new ApiError('User does not have the analyst badge — grant badge first', 400);

  const alreadyIn = profile.workerPool.some(function(id) {
    return id.toString() === userId.toString();
  });
  if (!alreadyIn) {
    profile.workerPool.push(userId);
    await profile.save();
  }
  res.json({ success: true, message: 'Worker added to pool', data: profile });
});

const removeWorkerFromPool = asyncHandler(async (req, res) => {
  const profile = await AnalystProfile.findById(req.params.id);
  if (!profile) throw new ApiError('Analyst profile not found', 404);
  profile.workerPool = profile.workerPool.filter(function(id) {
    return id.toString() !== req.params.userId;
  });
  await profile.save();
  res.json({ success: true, message: 'Worker removed from pool', data: profile });
});

// ─────────────────────────────────────────────────────────────────────────────
// USER BADGE MANAGEMENT (admin only)
// ─────────────────────────────────────────────────────────────────────────────

const grantAnalystBadge = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.userId);
  if (!user) throw new ApiError('User not found', 404);
  user.analystApproved = true;
  user.analystBadge    = true;
  await user.save();
  res.json({ success: true, message: 'Analyst badge granted to ' + user.name, data: user });
});

const revokeAnalystBadge = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.userId);
  if (!user) throw new ApiError('User not found', 404);
  user.analystBadge = false;
  await user.save();
  res.json({ success: true, message: 'Analyst badge revoked from ' + user.name, data: user });
});

// ─────────────────────────────────────────────────────────────────────────────
// getAnalystUsers — now paginated, searchable, and filterable by badge status
// GET /analyst/admin/users?page=1&limit=25&search=jane&badge=badged|nobadge
// ─────────────────────────────────────────────────────────────────────────────
const getAnalystUsers = asyncHandler(async (req, res) => {
  const page   = Math.max(1, parseInt(req.query.page)  || 1);
  const limit  = Math.min(200, parseInt(req.query.limit) || 25);
  const search = (req.query.search || '').trim();
  const badge  = req.query.badge; // 'badged' | 'nobadge' | undefined

  const query = { role: 'user' };
  if (search) {
    query.$or = [
      { name:  { $regex: search, $options: 'i' } },
      { email: { $regex: search, $options: 'i' } },
    ];
  }
  if (badge === 'badged')  query.analystBadge = true;
  if (badge === 'nobadge') query.analystBadge = { $ne: true };

  const [users, total] = await Promise.all([
    User.find(query)
      .select('name email analystBadge analystApproved isApproved createdAt')
      .sort({ name: 1 })
      .allowDiskUse(true)
      .skip((page - 1) * limit)
      .limit(limit),
    User.countDocuments(query),
  ]);

  res.json({
    success: true,
    data: users,
    pagination: { page, pages: Math.ceil(total / limit), total, count: users.length },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// CLAIM / RETURN
// ─────────────────────────────────────────────────────────────────────────────

const claimProfile = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const user   = await User.findById(userId);

  if (!user.analystBadge)
    throw new ApiError('You do not have the analyst badge to claim profiles', 403);

  const existing = await AnalystProfile.findOne({ currentHolder: userId });
  if (existing)
    throw new ApiError(
      'You already hold profile "' + existing.name + '". Return it before claiming another.',
      400
    );

  const profile = await AnalystProfile.findById(req.params.id)
    .populate('currentHolder', 'name');
  if (!profile)          throw new ApiError('Analyst profile not found', 404);
  if (!profile.isActive) throw new ApiError('This profile is not active', 400);
  if (profile.isTerminated) throw new ApiError('This profile has been terminated', 400);

  if (profile.currentHolder) {
    const holderName = profile.currentHolder.name || 'another user';
    throw new ApiError('Profile is currently held by ' + holderName, 400);
  }

  const inPool = profile.workerPool.some(function(id) {
    return id.toString() === userId.toString();
  });
  if (!inPool)
    throw new ApiError('You are not in the worker pool for this profile', 403);

  // Block claiming if this account has already hit the daily cap today
  const settings = await AnalystSettings.getSingleton();
  const today     = dayKey(new Date());
  const tomorrow  = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);

  const todaysAgg = await AnalystSession.aggregate([
    {
      $match: {
        profile:     profile._id,
        sessionDate: { $gte: today, $lt: tomorrow },
        status:      { $in: ['pending', 'approved'] },
      },
    },
    { $group: { _id: null, hours: { $sum: '$effectiveHours' } } },
  ]);
  const hoursToday = todaysAgg[0]?.hours || 0;
  if (hoursToday >= settings.maxHoursPerDay) {
    throw new ApiError(
      'This account has already reached its ' + settings.maxHoursPerDay + 'h daily limit for today',
      400
    );
  }

  const bm = await AnalystBenchmark.getCurrent();

  const session = await AnalystSession.create({
    worker:     userId,
    profile:    profile._id,
    claimedAt:  new Date(),
    status:     'active',
    hourlyRate: bm ? bm.payPerHour : 2000,
  });

  profile.currentHolder = userId;
  profile.claimedAt     = new Date();
  await profile.save();

  res.status(201).json({
    success: true,
    message: 'You have claimed "' + profile.name + '"',
    data:    { session, profile },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// returnProfile — CHANGED: takes a direct `hours` number instead of clock
// times, and enforces the global per-account daily cap (AnalystSettings).
// ─────────────────────────────────────────────────────────────────────────────
const returnProfile = asyncHandler(async (req, res) => {
  const { hours, notes } = req.body;
  const hoursNum = parseFloat(hours);
  if (!hours || isNaN(hoursNum) || hoursNum <= 0)
    throw new ApiError('hours is required and must be a positive number', 400);

  const session = await AnalystSession.findById(req.params.sessionId)
    .populate('profile');
  if (!session) throw new ApiError('Session not found', 404);
  if (session.worker.toString() !== req.user._id.toString())
    throw new ApiError('This is not your session', 403);
  if (session.status !== 'active')
    throw new ApiError('Session is already closed', 400);

  const profile = session.profile;
  const returnedAt = new Date();
  const today      = dayKey(returnedAt);
  const tomorrow    = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);

  // Enforce the global per-account daily cap, counting other sessions
  // already logged today for this same account.
  const settings = await AnalystSettings.getSingleton();
  const todaysAgg = await AnalystSession.aggregate([
    {
      $match: {
        profile:     profile._id,
        _id:         { $ne: session._id },
        sessionDate: { $gte: today, $lt: tomorrow },
        status:      { $in: ['pending', 'approved'] },
      },
    },
    { $group: { _id: null, hours: { $sum: '$effectiveHours' } } },
  ]);
  const hoursAlreadyToday = todaysAgg[0]?.hours || 0;
  const remaining = settings.maxHoursPerDay - hoursAlreadyToday;

  if (hoursNum > remaining) {
    throw new ApiError(
      'This would exceed the ' + settings.maxHoursPerDay + 'h daily limit for this account. ' +
      'Only ' + Math.max(0, remaining) + 'h remain today.',
      400
    );
  }

  session.returnedAt     = returnedAt;
  session.sessionDate    = today;
  session.hoursLogged    = hoursNum;
  session.effectiveHours = hoursNum;
  session.notes          = notes;
  session.status         = 'pending';
  await session.save();

  if (profile) {
    profile.currentHolder = null;
    profile.claimedAt     = null;
    await profile.save();
  }

  await AnalystPayment.syncForUser(req.user._id, session.month, session.year);

  res.json({
    success: true,
    message: 'Profile returned. ' + hoursNum + 'h logged and pending admin approval.',
    data:    session,
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// forceReturnProfile — superadmin-only. Ends an active claim on a worker's
// behalf without requiring hours (e.g. worker forgot to return, is
// unreachable, or needs to be removed from a stuck session).
// ─────────────────────────────────────────────────────────────────────────────
const forceReturnProfile = asyncHandler(async (req, res) => {
  if (req.user.role !== 'superadmin')
    throw new ApiError('Only superadmin can force-return a claimed account', 403);

  const profile = await AnalystProfile.findById(req.params.id);
  if (!profile) throw new ApiError('Analyst profile not found', 404);
  if (!profile.currentHolder)
    throw new ApiError('This profile is not currently claimed', 400);

  const session = await AnalystSession.findOne({ profile: profile._id, status: 'active' });
  if (session) {
    session.status          = 'rejected';
    session.returnedAt      = new Date();
    session.rejectionReason = req.body.reason || 'Force-returned by superadmin';
    session.forceReturnedBy = req.user._id;
    session.forceReturnedAt = new Date();
    await session.save();
  }

  profile.currentHolder = null;
  profile.claimedAt     = null;
  await profile.save();

  res.json({
    success: true,
    message: 'Profile force-returned and slot freed',
    data:    { profile, session },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// SESSION MANAGEMENT (admin)
// ─────────────────────────────────────────────────────────────────────────────

const getAllSessions = asyncHandler(async (req, res) => {
  const { status, userId, profileId, month, year, page, limit } = req.query;
  const p = parseInt(page) || 1;
  const l = parseInt(limit) || 50;
  const query = {};
  if (status)    query.status  = status;
  if (userId)    query.worker  = userId;
  if (profileId) query.profile = profileId;
  if (month)     query.month   = parseInt(month);
  if (year)      query.year    = parseInt(year);

  const sessions = await AnalystSession.find(query)
    .populate('worker',  'name email profilePhoto')
    .populate('profile', 'name accountBearerName')
    .sort({ createdAt: -1 })
    .skip((p - 1) * l)
    .limit(l);

  const total = await AnalystSession.countDocuments(query);
  res.json({
    success: true,
    data: sessions,
    pagination: { page: p, pages: Math.ceil(total / l), total },
  });
});

const approveSession = asyncHandler(async (req, res) => {
  const session = await AnalystSession.findById(req.params.id);
  if (!session) throw new ApiError('Session not found', 404);
  if (session.status === 'active') throw new ApiError('Session is still active', 400);

  if (req.body.adminHours !== undefined) {
    session.adminHours     = req.body.adminHours;
    session.effectiveHours = req.body.adminHours;
  }
  if (req.body.adminNotes) session.adminNotes = req.body.adminNotes;

  session.status     = 'approved';
  session.approvedBy = req.user._id;
  session.approvedAt = new Date();
  await session.save();

  await AnalystPayment.syncForUser(session.worker, session.month, session.year);

  res.json({ success: true, message: 'Session approved', data: session });
});

const rejectSession = asyncHandler(async (req, res) => {
  const session = await AnalystSession.findById(req.params.id);
  if (!session) throw new ApiError('Session not found', 404);
  if (session.status === 'active') throw new ApiError('Session is still active', 400);

  session.status          = 'rejected';
  session.rejectedBy      = req.user._id;
  session.rejectedAt      = new Date();
  session.rejectionReason = req.body.reason || 'Rejected by admin';
  if (req.body.adminNotes) session.adminNotes = req.body.adminNotes;
  await session.save();

  await AnalystPayment.syncForUser(session.worker, session.month, session.year);

  res.json({ success: true, message: 'Session rejected', data: session });
});

// ─────────────────────────────────────────────────────────────────────────────
// PAYMENT MANAGEMENT (admin)
// ─────────────────────────────────────────────────────────────────────────────

const getAnalystPayments = asyncHandler(async (req, res) => {
  const { userId, month, year, status, page, limit } = req.query;
  const p = parseInt(page) || 1;
  const l = parseInt(limit) || 50;
  const query = {};
  if (userId) query.user   = userId;
  if (month)  query.month  = parseInt(month);
  if (year)   query.year   = parseInt(year);
  if (status) query.status = status;

  const payments = await AnalystPayment.find(query)
    .populate('user',       'name email profilePhoto')
    .populate('paidBy',     'name')
    .populate('approvedBy', 'name')
    .sort({ year: -1, month: -1 })
    .skip((p - 1) * l)
    .limit(l);

  const total = await AnalystPayment.countDocuments(query);
  res.json({
    success: true,
    data: payments,
    pagination: { page: p, pages: Math.ceil(total / l), total },
  });
});

const markAnalystPaymentPaid = asyncHandler(async (req, res) => {
  const { userId, month, year } = req.body;
  if (!userId || !month || !year)
    throw new ApiError('userId, month and year are required', 400);

  const payment = await AnalystPayment.syncForUser(userId, parseInt(month), parseInt(year));
  payment.status   = 'paid';
  payment.paid     = true;
  payment.paidDate = new Date();
  payment.paidBy   = req.user._id;
  await payment.save();

  const populated = await AnalystPayment.findById(payment._id).populate('user', 'name email');
  res.json({ success: true, message: 'Analyst payment marked as paid', data: populated });
});

const approveAnalystPayment = asyncHandler(async (req, res) => {
  const payment = await AnalystPayment.findById(req.params.id);
  if (!payment) throw new ApiError('Payment not found', 404);
  payment.status     = 'approved';
  payment.approvedBy = req.user._id;
  payment.approvedAt = new Date();
  await payment.save();
  res.json({ success: true, message: 'Payment approved', data: payment });
});

// ─────────────────────────────────────────────────────────────────────────────
// getAllAccountsList — flat paginated list of every account (profile) with
// basic status, for a simple list view before drilling into detail+stats.
// GET /analyst/admin/accounts?page=1&limit=25&search=&status=available|claimed
// ─────────────────────────────────────────────────────────────────────────────
const getAllAccountsList = asyncHandler(async (req, res) => {
  const page   = Math.max(1, parseInt(req.query.page)  || 1);
  const limit  = Math.min(200, parseInt(req.query.limit) || 25);
  const search = (req.query.search || '').trim();
  const status = req.query.status; // 'available' | 'claimed'

  const query = {};
  if (search) {
    query.$or = [
      { name:              { $regex: search, $options: 'i' } },
      { accountBearerName: { $regex: search, $options: 'i' } },
      { email:             { $regex: search, $options: 'i' } },
    ];
  }
  if (status === 'available') query.currentHolder = null;
  if (status === 'claimed')   query.currentHolder = { $ne: null };

  const [accounts, total] = await Promise.all([
    AnalystProfile.find(query)
      .select('name accountBearerName email state country isActive isTerminated currentHolder createdAt')
      .populate('currentHolder', 'name')
      .sort({ name: 1 })
      .skip((page - 1) * limit)
      .limit(limit),
    AnalystProfile.countDocuments(query),
  ]);

  res.json({
    success: true,
    data: accounts,
    pagination: { page, pages: Math.ceil(total / limit), total, count: accounts.length },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// getAccountStats — daily / weekly / monthly / all-time hours for ONE
// account, built from approved sessions. Used for the account detail view
// and to power the production infographic dashboard.
// GET /analyst/admin/accounts/:id/stats
// ─────────────────────────────────────────────────────────────────────────────

const getAccountStats = asyncHandler(async (req, res) => {
  const profile = await AnalystProfile.findById(req.params.id)
    .populate('currentHolder', 'name')
    .populate('workerPool', 'name email');
  if (!profile) throw new ApiError('Analyst profile not found', 404);
 
  const approvedSessions = await AnalystSession.find({
    profile: profile._id,
    status:  'approved',
  })
    .populate('worker', 'name email')
    .sort({ sessionDate: -1 });
 
  const settings = await AnalystSettings.getSingleton();
  const maxHoursPerDay = settings.maxHoursPerDay;
 
  const now          = new Date();
  const startOfToday = dayKey(now);
  const startOfWeek  = new Date(startOfToday);
  startOfWeek.setDate(startOfWeek.getDate() - startOfWeek.getDay()); // Sunday
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
 
  let dailyHours = 0, weeklyHours = 0, monthlyHours = 0, allTimeHours = 0;
  const dailyBreakdown = {}; // 'YYYY-MM-DD' -> hours, for the trend chart
 
  // Per-worker accumulators, keyed by worker id, one bucket per period.
  // { id, name, today, week, month, allTime }
  const workerMap = {};
 
  const bumpWorker = (worker, period, hours) => {
    const id   = worker?._id ? worker._id.toString() : 'unknown';
    const name = worker?.name || 'Unknown';
    if (!workerMap[id]) {
      workerMap[id] = { id, name, today: 0, week: 0, month: 0, allTime: 0 };
    }
    workerMap[id][period] += hours;
  };
 
  approvedSessions.forEach((s) => {
    const d = s.sessionDate || s.returnedAt || s.claimedAt;
    const h = s.effectiveHours || 0;
 
allTimeHours += h;
    bumpWorker(s.worker, 'allTime', h);

    const dd = d ? new Date(d) : null;
    if (dd && !isNaN(dd.getTime())) {
      if (dd >= startOfMonth) { monthlyHours += h; bumpWorker(s.worker, 'month', h); }
      if (dd >= startOfWeek)  { weeklyHours  += h; bumpWorker(s.worker, 'week',  h); }
      if (dd >= startOfToday) { dailyHours   += h; bumpWorker(s.worker, 'today', h); }
    }


    const key = safeDayStr(d);
    if (key) dailyBreakdown[key] = (dailyBreakdown[key] || 0) + h;
  });
 
  const chartData = Object.entries(dailyBreakdown)
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-30)
    .map(([date, hours]) => ({ date, hours: Math.round(hours * 100) / 100 }));
 
  // Round worker buckets and drop workers with zero across all periods.
  const round2 = (n) => Math.round(n * 100) / 100;
  const workerBreakdown = Object.values(workerMap)
    .map((w) => ({
      id:      w.id,
      name:    w.name,
      today:   round2(w.today),
      week:    round2(w.week),
      month:   round2(w.month),
      allTime: round2(w.allTime),
    }))
    .filter((w) => w.allTime > 0)
    .sort((a, b) => b.allTime - a.allTime);
 
  // Denominators used by the front-end progress bar.
  const daysThisWeek  = Math.floor((startOfToday - startOfWeek) / 86400000) + 1; // 1..7
  const daysThisMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
 
  res.json({
    success: true,
    data: {
      profile,
      maxHoursPerDay,
      today:     round2(dailyHours),
      thisWeek:  round2(weeklyHours),
      thisMonth: round2(monthlyHours),
      allTime:   round2(allTimeHours),
      caps: {
        daily:   maxHoursPerDay,
        weekly:  round2(maxHoursPerDay * daysThisWeek),
        monthly: round2(maxHoursPerDay * daysThisMonth),
        // all-time has no natural cap — front-end falls back to the account total
      },
      workerBreakdown,
      chartData,
      sessionCount: approvedSessions.length,
    },
  });
});


 
// ── NEW: getAnalystProduction ────────────────────────────────────────────────
// GET /analyst/admin/production
// Global infographic dashboard across every account. Aggregates approved
// session hours by period, ranks the busiest accounts and workers, and returns
// a 30-day production trend for the whole operation.
const getAnalystProduction = asyncHandler(async (req, res) => {
  const settings = await AnalystSettings.getSingleton();
  const maxHoursPerDay = settings.maxHoursPerDay;
 
  const now          = new Date();
  const startOfToday = dayKey(now);
  const startOfWeek  = new Date(startOfToday);
  startOfWeek.setDate(startOfWeek.getDate() - startOfWeek.getDay());
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
 
  const [profileCount, activeClaims, bm, sessions] = await Promise.all([
    AnalystProfile.countDocuments({ isActive: true, isTerminated: { $ne: true } }),
    AnalystProfile.countDocuments({ currentHolder: { $ne: null } }),
    AnalystBenchmark.getCurrent(),
    AnalystSession.find({ status: 'approved' })
      .populate('worker',  'name')
      .populate('profile', 'name accountBearerName')
      .sort({ sessionDate: -1 }),
  ]);
 
  const hourlyRate = bm ? bm.payPerHour : 2000;
  const round2 = (n) => Math.round(n * 100) / 100;
 
  let today = 0, week = 0, month = 0, allTime = 0;
  const dayTrend    = {}; // 'YYYY-MM-DD' -> hours
  const accountMap  = {}; // accountId -> { id, name, bearer, today, week, month, allTime }
  const workerMap   = {}; // workerId  -> { id, name, today, week, month, allTime }
 
  const bump = (map, key, meta, period, hours) => {
    if (!map[key]) map[key] = { ...meta, today: 0, week: 0, month: 0, allTime: 0 };
    map[key][period] += hours;
  };
 
  sessions.forEach((s) => {
    const d = s.sessionDate || s.returnedAt || s.claimedAt;
    const h = s.effectiveHours || 0;
 
    const acc = typeof s.profile === 'object' && s.profile ? s.profile : null;
    const wk  = typeof s.worker  === 'object' && s.worker  ? s.worker  : null;
    const accId = acc?._id ? acc._id.toString() : 'unknown';
    const wkId  = wk?._id  ? wk._id.toString()  : 'unknown';
    const accMeta = { id: accId, name: acc?.name || 'Unknown', bearer: acc?.accountBearerName || '' };
    const wkMeta  = { id: wkId,  name: wk?.name  || 'Unknown' };
 
    allTime += h; bump(accountMap, accId, accMeta, 'allTime', h); bump(workerMap, wkId, wkMeta, 'allTime', h);
    const dd = d ? new Date(d) : null;
    if (dd && !isNaN(dd.getTime())) {
      if (dd >= startOfMonth) { month += h; bump(accountMap, accId, accMeta, 'month', h); bump(workerMap, wkId, wkMeta, 'month', h); }
      if (dd >= startOfWeek)  { week  += h; bump(accountMap, accId, accMeta, 'week',  h); bump(workerMap, wkId, wkMeta, 'week',  h); }
      if (dd >= startOfToday) { today += h; bump(accountMap, accId, accMeta, 'today', h); bump(workerMap, wkId, wkMeta, 'today', h); }
    }


    const key = safeDayStr(d);
    if (key) dayTrend[key] = (dayTrend[key] || 0) + h;
  });
 
  const finish = (map) => Object.values(map).map((r) => ({
    ...r,
    today:   round2(r.today),
    week:    round2(r.week),
    month:   round2(r.month),
    allTime: round2(r.allTime),
  }));
 
  const topAccounts = finish(accountMap).sort((a, b) => b.month - a.month).slice(0, 12);
  const topWorkers  = finish(workerMap).sort((a, b) => b.month - a.month).slice(0, 12);
 
  const trend = Object.entries(dayTrend)
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-30)
    .map(([date, hours]) => ({ date, hours: round2(hours) }));
 
  const daysThisWeek  = Math.floor((startOfToday - startOfWeek) / 86400000) + 1;
  const daysThisMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
 
  res.json({
    success: true,
    data: {
      totals: {
        today:   round2(today),
        week:    round2(week),
        month:   round2(month),
        allTime: round2(allTime),
      },
    earnings: {
        today:   Math.round(today   * hourlyRate),
        week:    Math.round(week    * hourlyRate),
        month:   Math.round(month   * hourlyRate),
        allTime: Math.round(allTime * hourlyRate),
      },
      adminCut: {
        rate:    ANALYST_ADMIN_CUT_RATE,             // 0.25
        today:   Math.round(today   * hourlyRate * ANALYST_ADMIN_CUT_RATE),
        week:    Math.round(week    * hourlyRate * ANALYST_ADMIN_CUT_RATE),
        month:   Math.round(month   * hourlyRate * ANALYST_ADMIN_CUT_RATE),
        allTime: Math.round(allTime * hourlyRate * ANALYST_ADMIN_CUT_RATE),
      },
      caps: {
        daily:   round2(maxHoursPerDay * Math.max(1, activeClaims || profileCount)),
        weekly:  round2(maxHoursPerDay * profileCount * daysThisWeek),
        monthly: round2(maxHoursPerDay * profileCount * daysThisMonth),
      },
      hourlyRate,
      accountCount:  profileCount,
      activeClaims,
      sessionCount:  sessions.length,
      topAccounts,
      topWorkers,
      trend,
      maxHoursPerDay,
    },
  });
});
 

// ─────────────────────────────────────────────────────────────────────────────
// SHARED VIEWS (user + admin)
// ─────────────────────────────────────────────────────────────────────────────

 

const getPublicAnalystProfiles = asyncHandler(async (req, res) => {
  const userId = req.user._id.toString();
 
  const profiles = await AnalystProfile.find({ isActive: true })
    .populate('currentHolder', 'name profilePhoto')
    .populate('workerPool',    'name')
    .sort({ name: 1 });
 
  const settings       = await AnalystSettings.getSingleton();
  const maxHoursPerDay = settings.maxHoursPerDay;
 
  const now          = new Date();
  const startOfToday = dayKey(now);
  const startOfWeek  = new Date(startOfToday);
  startOfWeek.setDate(startOfWeek.getDate() - startOfWeek.getDay()); // Sunday-based
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
 
  // One pass over all approved sessions, grouped by profile + worker.
  const approved = await AnalystSession.find({ status: 'approved' })
    .populate('worker', 'name')
    .select('profile worker effectiveHours sessionDate returnedAt claimedAt');
 
  // Pending sessions (returned but not yet vetted) — shown separately so
  // everyone can see hours are "in review", but they don't count as done yet.
  const pending = await AnalystSession.find({ status: 'pending' })
    .select('profile hoursLogged effectiveHours');
  const pendingMap = {}; // profileId -> pending hours
  pending.forEach((s) => {
    const pid = s.profile ? s.profile.toString() : null;
    if (!pid) return;
    pendingMap[pid] = (pendingMap[pid] || 0) + (s.effectiveHours || s.hoursLogged || 0);
  });
 
  // profileId -> { today, week, month, allTime, workers: { workerId -> {id,name,today,week,month,allTime} } }
  const statMap = {};
  const round2  = (n) => Math.round(n * 100) / 100;
 
  const ensureProfile = (pid) => {
    if (!statMap[pid]) statMap[pid] = { today: 0, week: 0, month: 0, allTime: 0, workers: {} };
    return statMap[pid];
  };
  const ensureWorker = (bucket, w) => {
    const id   = w?._id ? w._id.toString() : 'unknown';
    const name = w?.name || 'Unknown';
    if (!bucket.workers[id]) bucket.workers[id] = { id, name, today: 0, week: 0, month: 0, allTime: 0 };
    return bucket.workers[id];
  };
 
  approved.forEach((s) => {
    const pid = s.profile ? s.profile.toString() : null;
    if (!pid) return;
    const d = s.sessionDate || s.returnedAt || s.claimedAt;
    const h = s.effectiveHours || 0;
 
    const b = ensureProfile(pid);
    const w = ensureWorker(b, s.worker);
 
    b.allTime += h; w.allTime += h;
    if (d >= startOfMonth) { b.month += h; w.month += h; }
    if (d >= startOfWeek)  { b.week  += h; w.week  += h; }
    if (d >= startOfToday) { b.today += h; w.today += h; }
  });
 
  const daysThisWeek  = Math.floor((startOfToday - startOfWeek) / 86400000) + 1;
  const daysThisMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
 
  const enriched = profiles.map((p) => {
    const obj = p.toObject();
    const pid = p._id.toString();
    const isMine = p.currentHolder ? p.currentHolder._id.toString() === userId : false;
 
    obj.isMine      = isMine;
    obj.inPool      = p.workerPool.some((w) => w._id.toString() === userId);
    obj.isAvailable = !p.currentHolder;
 
    // Credentials only for the current holder — strip for everyone else.
    if (!isMine) {
      delete obj.loginDetails;
      delete obj.loginMethod;
      delete obj.accountName;
    }
 
    const b = statMap[pid] || { today: 0, week: 0, month: 0, allTime: 0, workers: {} };
    obj.today     = round2(b.today);
    obj.thisWeek  = round2(b.week);
    obj.thisMonth = round2(b.month);
    obj.allTime   = round2(b.allTime);
 
    obj.workerBreakdown = Object.values(b.workers)
      .map((w) => ({
        id: w.id, name: w.name,
        today: round2(w.today), week: round2(w.week),
        month: round2(w.month), allTime: round2(w.allTime),
      }))
      .filter((w) => w.allTime > 0)
      .sort((a, z) => z.allTime - a.allTime);
 
    obj.maxHoursPerDay = maxHoursPerDay;
    obj.caps = {
      daily:   maxHoursPerDay,
      weekly:  round2(maxHoursPerDay * daysThisWeek),
      monthly: round2(maxHoursPerDay * daysThisMonth),
    };
    obj.pendingHours = round2(pendingMap[pid] || 0);
 
    return obj;
  });
 
  res.json({ success: true, data: enriched });
});
 

const getMySessions = asyncHandler(async (req, res) => {
  const { month, year, page, limit } = req.query;
  const p = parseInt(page) || 1;
  const l = parseInt(limit) || 20;
  const query = { worker: req.user._id };
  if (month) query.month = parseInt(month);
  if (year)  query.year  = parseInt(year);

  const sessions = await AnalystSession.find(query)
    .populate('profile', 'name accountBearerName')
    .sort({ createdAt: -1 })
    .skip((p - 1) * l)
    .limit(l);

  const total = await AnalystSession.countDocuments(query);
  res.json({
    success: true,
    data: sessions,
    pagination: { page: p, pages: Math.ceil(total / l), total },
  });
});

const getMyAnalystPayments = asyncHandler(async (req, res) => {
  const payments = await AnalystPayment.find({ user: req.user._id })
    .sort({ year: -1, month: -1 });
  res.json({ success: true, data: payments });
});

const getAnalystTopEarners = asyncHandler(async (req, res) => {
  const now = new Date();
  const m   = req.query.month ? parseInt(req.query.month) : now.getMonth() + 1;
  const y   = req.query.year  ? parseInt(req.query.year)  : now.getFullYear();

  const agg = await AnalystSession.aggregate([
    { $match: { month: m, year: y, status: 'approved' } },
    {
      $group: {
        _id:          '$worker',
        totalHours:   { $sum: '$effectiveHours' },
        sessionCount: { $sum: 1 },
      },
    },
    { $sort: { totalHours: -1 } },
    { $limit: 20 },
    {
      $lookup: {
        from:         'users',
        localField:   '_id',
        foreignField: '_id',
        as:           'user',
      },
    },
    { $unwind: '$user' },
  ]);

  const bm         = await AnalystBenchmark.getCurrent();
  const hourlyRate = bm ? bm.payPerHour : 2000;
  const myId       = req.user._id.toString();

  const earners = agg.map(function(row, idx) {
    return {
      rank:          idx + 1,
      userId:        row._id,
      name:          row.user.name,
      hours:         Math.round(row.totalHours * 100) / 100,
      earnings:      Math.round(row.totalHours * hourlyRate),
      sessions:      row.sessionCount,
      isCurrentUser: row._id.toString() === myId,
    };
  });

  res.json({
    success: true,
    data: {
      month: m, year: y, earners, hourlyRate,
      currentUserEntry: earners.find(function(e) { return e.isCurrentUser; }) || null,
    },
  });
});

const getAnalystDashboard = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const now    = new Date();
  const month  = now.getMonth() + 1;
  const year   = now.getFullYear();

  const sessions = await AnalystSession.find({ worker: userId, month, year })
    .populate('profile', 'name');

  const approved = sessions.filter(function(s) { return s.status === 'approved'; });
  const pending  = sessions.filter(function(s) { return s.status === 'pending';  });
  const active   = sessions.find(function(s)   { return s.status === 'active';   });

  const totalHours   = approved.reduce(function(s, x) { return s + x.effectiveHours; }, 0);
  const pendingHours = pending.reduce(function(s, x)  { return s + x.hoursLogged;    }, 0);

  const bm         = await AnalystBenchmark.getCurrent();
  const hourlyRate = bm ? bm.payPerHour : 2000;

  const weeklyMap = {};
  approved.forEach(function(s) {
    const weekOfMonth = Math.ceil(new Date(s.claimedAt).getDate() / 7);
    weeklyMap[weekOfMonth] = (weeklyMap[weekOfMonth] || 0) + s.effectiveHours;
  });
  const weeklyBreakdown = Object.entries(weeklyMap).map(function(entry) {
    const week  = entry[0];
    const hours = entry[1];
    return { week: 'Week ' + week, hours: hours, earnings: Math.round(hours * hourlyRate) };
  });

  const lifetimeAgg = await AnalystSession.aggregate([
    { $match: { worker: new mongoose.Types.ObjectId(userId), status: 'approved' } },
    { $group: { _id: null, totalHours: { $sum: '$effectiveHours' }, count: { $sum: 1 } } },
  ]);
  const lifetimeHours    = lifetimeAgg[0] ? lifetimeAgg[0].totalHours : 0;
  const lifetimeEarnings = Math.round(lifetimeHours * hourlyRate);

  const payment = await AnalystPayment.findOne({ user: userId, month, year });

  const heldProfile = await AnalystProfile.findOne({ currentHolder: userId })
    .select('name accountBearerName claimedAt');

  const settings = await AnalystSettings.getSingleton();

  res.json({
    success: true,
    data: {
      currentMonth:    { month, year },
      totalHours:      Math.round(totalHours * 100) / 100,
      pendingHours:    Math.round(pendingHours * 100) / 100,
      earnings:        Math.round(totalHours * hourlyRate),
      pendingEarnings: Math.round(pendingHours * hourlyRate),
      hourlyRate,
      sessionCount:    sessions.length,
      approvedCount:   approved.length,
      pendingCount:    pending.length,
      weeklyBreakdown,
      lifetimeHours:    Math.round(lifetimeHours * 100) / 100,
      lifetimeEarnings,
      payment:          payment || null,
      heldProfile:      heldProfile || null,
      activeSession:    active || null,
      maxHoursPerDay:   settings.maxHoursPerDay,
    },
  });
});

module.exports = {
  getAnalystSettings,
  updateAnalystSettings,
  createAnalystBenchmark,
  getAnalystBenchmarks,
  updateAnalystBenchmark,
  createAnalystProfile,
  getAllAnalystProfiles,
  getAnalystProfileById,
  updateAnalystProfile,
  deleteAnalystProfile,
  addWorkerToPool,
  removeWorkerFromPool,
  grantAnalystBadge,
  revokeAnalystBadge,
  getAnalystUsers,
  claimProfile,
  returnProfile,
  forceReturnProfile,
  getAllSessions,
  approveSession,
  rejectSession,
  getAnalystPayments,
  markAnalystPaymentPaid,
  approveAnalystPayment,
  getAllAccountsList,
  getAccountStats,
  getPublicAnalystProfiles,
  getMySessions,
  getMyAnalystPayments,
  getAnalystTopEarners,
  getAnalystDashboard,
  getAnalystProduction,
};