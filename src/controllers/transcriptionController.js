const mongoose                = require('mongoose');
const TranscriptionProfile    = require('../models/TranscriptionProfile');
const TranscriptionSession    = require('../models/TranscriptionSession');
const TranscriptionPayment    = require('../models/TranscriptionPayment');
const TranscriptionBenchmark  = require('../models/TranscriptionBenchmark');
const TranscriptionSettings   = require('../models/TranscriptionSettings');
const User                    = require('../models/User');
const { asyncHandler, ApiError } = require('../middleware/errorHandler');

const TRANSCRIPTION_ADMIN_CUT_RATE = 0.25;

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────

/** Midnight UTC for a given date — used to key sessions to a calendar day */
function dayKey(date) {
  const d = new Date(date);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/** Safe 'YYYY-MM-DD' string. Returns null for missing/invalid dates. */
function safeDayStr(date) {
  if (!date) return null;
  const d = new Date(date);
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/**
 * Derive ISO week number and year from a Date.
 * Returns { week, year, weekStart (Monday), weekEnd (Sunday) }.
 */
function isoWeekOf(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  const year = d.getUTCFullYear();

  const src       = new Date(date);
  const dow       = src.getUTCDay() || 7; // Mon=1 … Sun=7
  const monday    = new Date(Date.UTC(src.getUTCFullYear(), src.getUTCMonth(), src.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - (dow - 1));
  const sunday    = new Date(monday);
  sunday.setUTCDate(sunday.getUTCDate() + 6);
  sunday.setUTCHours(23, 59, 59, 999);

  return { week, year, weekStart: monday, weekEnd: sunday };
}

// ─────────────────────────────────────────────────────────────────────────────
// GLOBAL SETTINGS (superadmin only)
// ─────────────────────────────────────────────────────────────────────────────

const getTranscriptionSettings = asyncHandler(async (req, res) => {
  const settings = await TranscriptionSettings.getSingleton();
  res.json({ success: true, data: settings });
});

const updateTranscriptionSettings = asyncHandler(async (req, res) => {
  if (req.user.role !== 'superadmin')
    throw new ApiError('Only superadmin can change this setting', 403);

  const { maxTasksPerDay } = req.body;
  if (maxTasksPerDay == null || maxTasksPerDay < 1)
    throw new ApiError('maxTasksPerDay must be at least 1', 400);

  const settings = await TranscriptionSettings.getSingleton();
  settings.maxTasksPerDay = maxTasksPerDay;
  settings.updatedBy      = req.user._id;
  await settings.save();

  res.json({ success: true, message: 'Transcription settings updated', data: settings });
});

// ─────────────────────────────────────────────────────────────────────────────
// BENCHMARKS (admin only)
// ─────────────────────────────────────────────────────────────────────────────

const createTranscriptionBenchmark = asyncHandler(async (req, res) => {
  const { minutesPerTask, ratePerHour, weekStartDate, notes } = req.body;
  if (!minutesPerTask || !ratePerHour || !weekStartDate)
    throw new ApiError('minutesPerTask, ratePerHour and weekStartDate are required', 400);

  // weekStartDate must be a Monday — derive weekStart/weekEnd
  const startD = new Date(weekStartDate);
  if (isNaN(startD.getTime())) throw new ApiError('weekStartDate is not a valid date', 400);

  // Snap to Monday midnight UTC
  const dow = startD.getUTCDay();
  if (dow !== 1) throw new ApiError('weekStartDate must be a Monday', 400);

  const weekStart = new Date(Date.UTC(startD.getUTCFullYear(), startD.getUTCMonth(), startD.getUTCDate()));
  const weekEnd   = new Date(weekStart);
  weekEnd.setUTCDate(weekEnd.getUTCDate() + 6);
  weekEnd.setUTCHours(23, 59, 59, 999);

  // Deactivate all previous benchmarks
  await TranscriptionBenchmark.updateMany({}, { isActive: false });

  const bm = await TranscriptionBenchmark.create({
    minutesPerTask: parseFloat(minutesPerTask),
    ratePerHour:    parseFloat(ratePerHour),
    weekStart,
    weekEnd,
    notes,
    isActive:  true,
    createdBy: req.user._id,
  });

  res.status(201).json({ success: true, message: 'Transcription benchmark created', data: bm });
});

const getTranscriptionBenchmarks = asyncHandler(async (req, res) => {
  const bms = await TranscriptionBenchmark.find()
    .sort({ createdAt: -1 })
    .populate('createdBy', 'name');
  res.json({ success: true, data: bms });
});

const updateTranscriptionBenchmark = asyncHandler(async (req, res) => {
  const bm = await TranscriptionBenchmark.findById(req.params.id);
  if (!bm) throw new ApiError('Benchmark not found', 404);
  const allowed = ['minutesPerTask', 'ratePerHour', 'notes', 'isActive'];
  allowed.forEach(function (f) { if (req.body[f] !== undefined) bm[f] = req.body[f]; });
  await bm.save();
  res.json({ success: true, message: 'Benchmark updated', data: bm });
});

// ─────────────────────────────────────────────────────────────────────────────
// PROFILES (admin CRUD)
// ─────────────────────────────────────────────────────────────────────────────

const createTranscriptionProfile = asyncHandler(async (req, res) => {
  const {
    name, description, accountBearerName, email, state, country,
    accountName, loginDetails, loginMethod,
  } = req.body;
  if (!name || !accountBearerName)
    throw new ApiError('name and accountBearerName are required', 400);

  const profile = await TranscriptionProfile.create({
    name, description, accountBearerName, email, state, country,
    accountName, loginDetails, loginMethod,
    createdBy: req.user._id,
  });
  res.status(201).json({ success: true, message: 'Transcription profile created', data: profile });
});

const getAllTranscriptionProfiles = asyncHandler(async (req, res) => {
  const profiles = await TranscriptionProfile.find()
    .populate('currentHolder', 'name email profilePhoto')
    .populate('workerPool',    'name email transcriptionBadge')
    .sort({ createdAt: -1 });
  res.json({ success: true, data: profiles });
});

const getTranscriptionProfileById = asyncHandler(async (req, res) => {
  const profile = await TranscriptionProfile.findById(req.params.id)
    .populate('currentHolder', 'name email profilePhoto')
    .populate('workerPool',    'name email transcriptionBadge')
    .populate('createdBy',     'name');
  if (!profile) throw new ApiError('Transcription profile not found', 404);
  res.json({ success: true, data: profile });
});

const updateTranscriptionProfile = asyncHandler(async (req, res) => {
  const profile = await TranscriptionProfile.findById(req.params.id);
  if (!profile) throw new ApiError('Transcription profile not found', 404);
  const allowed = [
    'name', 'description', 'accountBearerName', 'email', 'state', 'country',
    'accountName', 'loginDetails', 'loginMethod',
    'adminCutPercentage', 'isTerminated', 'isActive',
  ];
  allowed.forEach(function (f) { if (req.body[f] !== undefined) profile[f] = req.body[f]; });
  await profile.save();
  res.json({ success: true, message: 'Profile updated', data: profile });
});

const deleteTranscriptionProfile = asyncHandler(async (req, res) => {
  const profile = await TranscriptionProfile.findById(req.params.id);
  if (!profile) throw new ApiError('Transcription profile not found', 404);
  if (profile.currentHolder)
    throw new ApiError('Cannot delete a profile that is currently claimed', 400);
  await TranscriptionProfile.findByIdAndDelete(req.params.id);
  res.json({ success: true, message: 'Profile deleted' });
});

// ── Worker pool management ───────────────────────────────────────────────────

const addWorkerToPool = asyncHandler(async (req, res) => {
  const { userId } = req.body;
  const profile = await TranscriptionProfile.findById(req.params.id);
  if (!profile) throw new ApiError('Transcription profile not found', 404);

  const user = await User.findById(userId);
  if (!user) throw new ApiError('User not found', 404);
  if (!user.transcriptionBadge)
    throw new ApiError('User does not have the transcription badge — grant badge first', 400);

  const alreadyIn = profile.workerPool.some(function (id) {
    return id.toString() === userId.toString();
  });
  if (!alreadyIn) {
    profile.workerPool.push(userId);
    await profile.save();
  }
  res.json({ success: true, message: 'Worker added to pool', data: profile });
});

const removeWorkerFromPool = asyncHandler(async (req, res) => {
  const profile = await TranscriptionProfile.findById(req.params.id);
  if (!profile) throw new ApiError('Transcription profile not found', 404);
  profile.workerPool = profile.workerPool.filter(function (id) {
    return id.toString() !== req.params.userId;
  });
  await profile.save();
  res.json({ success: true, message: 'Worker removed from pool', data: profile });
});

// ─────────────────────────────────────────────────────────────────────────────
// USER BADGE MANAGEMENT (admin only)
// ─────────────────────────────────────────────────────────────────────────────

const grantTranscriptionBadge = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.userId);
  if (!user) throw new ApiError('User not found', 404);
  user.transcriptionBadge    = true;
  user.transcriptionApproved = true;
  await user.save();
  res.json({ success: true, message: 'Transcription badge granted to ' + user.name, data: user });
});

const revokeTranscriptionBadge = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.userId);
  if (!user) throw new ApiError('User not found', 404);
  user.transcriptionBadge = false;
  await user.save();
  res.json({ success: true, message: 'Transcription badge revoked from ' + user.name, data: user });
});

const getTranscriptionUsers = asyncHandler(async (req, res) => {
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
  if (badge === 'badged')  query.transcriptionBadge = true;
  if (badge === 'nobadge') query.transcriptionBadge = { $ne: true };

  const [users, total] = await Promise.all([
    User.find(query)
      .select('name email transcriptionBadge transcriptionApproved isApproved createdAt')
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

  if (!user.transcriptionBadge)
    throw new ApiError('You do not have the transcription badge to claim profiles', 403);

  // One claim at a time
  const existing = await TranscriptionProfile.findOne({ currentHolder: userId });
  if (existing)
    throw new ApiError(
      'You already hold profile "' + existing.name + '". Return it before claiming another.',
      400
    );

  const profile = await TranscriptionProfile.findById(req.params.id)
    .populate('currentHolder', 'name');
  if (!profile)             throw new ApiError('Transcription profile not found', 404);
  if (!profile.isActive)    throw new ApiError('This profile is not active', 400);
  if (profile.isTerminated) throw new ApiError('This profile has been terminated', 400);
  if (profile.currentHolder) {
    throw new ApiError('Profile is currently held by ' + profile.currentHolder.name, 400);
  }

  const inPool = profile.workerPool.some(function (id) {
    return id.toString() === userId.toString();
  });
  if (!inPool)
    throw new ApiError('You are not in the worker pool for this profile', 403);

  // Check daily task cap for today
  const settings = await TranscriptionSettings.getSingleton();
  const today    = dayKey(new Date());
  const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);

  const todaysAgg = await TranscriptionSession.aggregate([
    {
      $match: {
        profile:     profile._id,
        sessionDate: { $gte: today, $lt: tomorrow },
        status:      { $in: ['pending', 'approved'] },
      },
    },
    { $group: { _id: null, tasks: { $sum: '$effectiveTasks' } } },
  ]);
  const tasksToday = todaysAgg[0]?.tasks || 0;
  if (tasksToday >= settings.maxTasksPerDay) {
    throw new ApiError(
      'This account has already reached its ' + settings.maxTasksPerDay + ' task daily limit for today',
      400
    );
  }

  // Snapshot the active benchmark at claim time
  const bm = await TranscriptionBenchmark.getCurrent();

  const session = await TranscriptionSession.create({
    worker:         userId,
    profile:        profile._id,
    claimedAt:      new Date(),
    status:         'active',
    minutesPerTask: bm ? bm.minutesPerTask : 10,
    ratePerHour:    bm ? bm.ratePerHour    : 2000,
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

const returnProfile = asyncHandler(async (req, res) => {
  const { tasks, notes } = req.body;
  const tasksNum = parseInt(tasks, 10);
  if (!tasks || isNaN(tasksNum) || tasksNum <= 0)
    throw new ApiError('tasks is required and must be a positive integer', 400);

  const session = await TranscriptionSession.findById(req.params.sessionId)
    .populate('profile');
  if (!session) throw new ApiError('Session not found', 404);
  if (session.worker.toString() !== req.user._id.toString())
    throw new ApiError('This is not your session', 403);
  if (session.status !== 'active')
    throw new ApiError('Session is already closed', 400);

  const profile    = session.profile;
  const returnedAt = new Date();
  const today      = dayKey(returnedAt);
  const tomorrow   = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);

  // Enforce global per-account daily task cap
  const settings = await TranscriptionSettings.getSingleton();
  const todaysAgg = await TranscriptionSession.aggregate([
    {
      $match: {
        profile:     profile._id,
        _id:         { $ne: session._id },
        sessionDate: { $gte: today, $lt: tomorrow },
        status:      { $in: ['pending', 'approved'] },
      },
    },
    { $group: { _id: null, tasks: { $sum: '$effectiveTasks' } } },
  ]);
  const tasksAlreadyToday = todaysAgg[0]?.tasks || 0;
  const remaining = settings.maxTasksPerDay - tasksAlreadyToday;

  if (tasksNum > remaining) {
    throw new ApiError(
      'This would exceed the ' + settings.maxTasksPerDay + ' task daily limit for this account. ' +
      'Only ' + Math.max(0, remaining) + ' tasks remain today.',
      400
    );
  }

  const { week, year } = isoWeekOf(returnedAt);

  session.returnedAt     = returnedAt;
  session.sessionDate    = today;
  session.tasksLogged    = tasksNum;
  session.effectiveTasks = tasksNum;
  session.notes          = notes;
  session.status         = 'pending';
  session.week           = week;
  session.year           = year;
  await session.save();

  if (profile) {
    profile.currentHolder = null;
    profile.claimedAt     = null;
    await profile.save();
  }

  await TranscriptionPayment.syncForUser(req.user._id, week, year);

  res.json({
    success: true,
    message: 'Profile returned. ' + tasksNum + ' tasks logged and pending admin approval.',
    data:    session,
  });
});

// Force-return (superadmin only) ─────────────────────────────────────────────

const forceReturnProfile = asyncHandler(async (req, res) => {
  if (req.user.role !== 'superadmin')
    throw new ApiError('Only superadmin can force-return a claimed account', 403);

  const profile = await TranscriptionProfile.findById(req.params.id);
  if (!profile) throw new ApiError('Transcription profile not found', 404);
  if (!profile.currentHolder)
    throw new ApiError('This profile is not currently claimed', 400);

  const session = await TranscriptionSession.findOne({ profile: profile._id, status: 'active' });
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
  const { status, userId, profileId, week, year, page, limit } = req.query;
  const p = parseInt(page) || 1;
  const l = parseInt(limit) || 50;
  const query = {};
  if (status)    query.status  = status;
  if (userId)    query.worker  = userId;
  if (profileId) query.profile = profileId;
  if (week)      query.week    = parseInt(week);
  if (year)      query.year    = parseInt(year);

  const sessions = await TranscriptionSession.find(query)
    .populate('worker',  'name email profilePhoto')
    .populate('profile', 'name accountBearerName')
    .sort({ createdAt: -1 })
    .skip((p - 1) * l)
    .limit(l);

  const total = await TranscriptionSession.countDocuments(query);
  res.json({
    success: true,
    data: sessions,
    pagination: { page: p, pages: Math.ceil(total / l), total },
  });
});

const approveSession = asyncHandler(async (req, res) => {
  const session = await TranscriptionSession.findById(req.params.id);
  if (!session) throw new ApiError('Session not found', 404);
  if (session.status === 'active') throw new ApiError('Session is still active', 400);

  if (req.body.adminTasks !== undefined) {
    session.adminTasks     = parseInt(req.body.adminTasks, 10);
    session.effectiveTasks = session.adminTasks;
  }
  if (req.body.adminNotes) session.adminNotes = req.body.adminNotes;

  session.status     = 'approved';
  session.approvedBy = req.user._id;
  session.approvedAt = new Date();
  await session.save();

  await TranscriptionPayment.syncForUser(session.worker, session.week, session.year);

  res.json({ success: true, message: 'Session approved', data: session });
});

const rejectSession = asyncHandler(async (req, res) => {
  const session = await TranscriptionSession.findById(req.params.id);
  if (!session) throw new ApiError('Session not found', 404);
  if (session.status === 'active') throw new ApiError('Session is still active', 400);

  session.status          = 'rejected';
  session.rejectedBy      = req.user._id;
  session.rejectedAt      = new Date();
  session.rejectionReason = req.body.reason || 'Rejected by admin';
  if (req.body.adminNotes) session.adminNotes = req.body.adminNotes;
  await session.save();

  await TranscriptionPayment.syncForUser(session.worker, session.week, session.year);

  res.json({ success: true, message: 'Session rejected', data: session });
});

// ─────────────────────────────────────────────────────────────────────────────
// PAYMENT MANAGEMENT (admin)
// ─────────────────────────────────────────────────────────────────────────────

const getTranscriptionPayments = asyncHandler(async (req, res) => {
  const { userId, week, year, status, page, limit } = req.query;
  const p = parseInt(page) || 1;
  const l = parseInt(limit) || 50;
  const query = {};
  if (userId) query.user   = userId;
  if (week)   query.week   = parseInt(week);
  if (year)   query.year   = parseInt(year);
  if (status) query.status = status;

  const payments = await TranscriptionPayment.find(query)
    .populate('user',       'name email profilePhoto')
    .populate('paidBy',     'name')
    .populate('approvedBy', 'name')
    .sort({ year: -1, week: -1 })
    .skip((p - 1) * l)
    .limit(l);

  const total = await TranscriptionPayment.countDocuments(query);
  res.json({
    success: true,
    data: payments,
    pagination: { page: p, pages: Math.ceil(total / l), total },
  });
});

const markTranscriptionPaymentPaid = asyncHandler(async (req, res) => {
  const { userId, week, year } = req.body;
  if (!userId || !week || !year)
    throw new ApiError('userId, week and year are required', 400);

  const payment = await TranscriptionPayment.syncForUser(userId, parseInt(week), parseInt(year));
  payment.status   = 'paid';
  payment.paid     = true;
  payment.paidDate = new Date();
  payment.paidBy   = req.user._id;
  await payment.save();

  const populated = await TranscriptionPayment.findById(payment._id).populate('user', 'name email');
  res.json({ success: true, message: 'Transcription payment marked as paid', data: populated });
});

const approveTranscriptionPayment = asyncHandler(async (req, res) => {
  const payment = await TranscriptionPayment.findById(req.params.id);
  if (!payment) throw new ApiError('Payment not found', 404);
  payment.status     = 'approved';
  payment.approvedBy = req.user._id;
  payment.approvedAt = new Date();
  await payment.save();
  res.json({ success: true, message: 'Payment approved', data: payment });
});

// ─────────────────────────────────────────────────────────────────────────────
// ACCOUNTS LIST (admin) — flat paginated list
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
    TranscriptionProfile.find(query)
      .select('name accountBearerName email state country isActive isTerminated currentHolder createdAt')
      .populate('currentHolder', 'name')
      .sort({ name: 1 })
      .skip((page - 1) * limit)
      .limit(limit),
    TranscriptionProfile.countDocuments(query),
  ]);

  res.json({
    success: true,
    data: accounts,
    pagination: { page, pages: Math.ceil(total / limit), total, count: accounts.length },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// ACCOUNT STATS (admin) — per-account task breakdown
// ─────────────────────────────────────────────────────────────────────────────

const getAccountStats = asyncHandler(async (req, res) => {
  const profile = await TranscriptionProfile.findById(req.params.id)
    .populate('currentHolder', 'name')
    .populate('workerPool', 'name email');
  if (!profile) throw new ApiError('Transcription profile not found', 404);

  const approvedSessions = await TranscriptionSession.find({
    profile: profile._id,
    status:  'approved',
  })
    .populate('worker', 'name email')
    .sort({ sessionDate: -1 });

  const settings = await TranscriptionSettings.getSingleton();

  const now          = new Date();
  const startOfToday = dayKey(now);
  const startOfWeek  = new Date(startOfToday);
  const dow = startOfToday.getUTCDay() || 7;
  startOfWeek.setUTCDate(startOfWeek.getUTCDate() - (dow - 1)); // Monday
  const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

  let dailyTasks = 0, weeklyTasks = 0, monthlyTasks = 0, allTimeTasks = 0;
  const dailyBreakdown = {};
  const workerMap = {};

  const bumpWorker = (worker, period, tasks) => {
    const id   = worker?._id ? worker._id.toString() : 'unknown';
    const name = worker?.name || 'Unknown';
    if (!workerMap[id]) workerMap[id] = { id, name, today: 0, week: 0, month: 0, allTime: 0 };
    workerMap[id][period] += tasks;
  };

  approvedSessions.forEach((s) => {
    const d = s.sessionDate || s.returnedAt || s.claimedAt;
    const t = s.effectiveTasks || 0;

    allTimeTasks += t;
    bumpWorker(s.worker, 'allTime', t);

    const dd = d ? new Date(d) : null;
    if (dd && !isNaN(dd.getTime())) {
      if (dd >= startOfMonth) { monthlyTasks += t; bumpWorker(s.worker, 'month', t); }
      if (dd >= startOfWeek)  { weeklyTasks  += t; bumpWorker(s.worker, 'week',  t); }
      if (dd >= startOfToday) { dailyTasks   += t; bumpWorker(s.worker, 'today', t); }
    }

    const key = safeDayStr(d);
    if (key) dailyBreakdown[key] = (dailyBreakdown[key] || 0) + t;
  });

  const chartData = Object.entries(dailyBreakdown)
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-30)
    .map(([date, tasks]) => ({ date, tasks }));

  const workerBreakdown = Object.values(workerMap)
    .filter((w) => w.allTime > 0)
    .sort((a, b) => b.allTime - a.allTime);

  const daysThisWeek  = Math.floor((startOfToday - startOfWeek) / 86400000) + 1;
  const daysThisMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();

  res.json({
    success: true,
    data: {
      profile,
      maxTasksPerDay: settings.maxTasksPerDay,
      today:     dailyTasks,
      thisWeek:  weeklyTasks,
      thisMonth: monthlyTasks,
      allTime:   allTimeTasks,
      caps: {
        daily:   settings.maxTasksPerDay,
        weekly:  settings.maxTasksPerDay * daysThisWeek,
        monthly: settings.maxTasksPerDay * daysThisMonth,
      },
      workerBreakdown,
      chartData,
      sessionCount: approvedSessions.length,
    },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// PRODUCTION DASHBOARD (admin) — global aggregation
// ─────────────────────────────────────────────────────────────────────────────

const getTranscriptionProduction = asyncHandler(async (req, res) => {
  const settings = await TranscriptionSettings.getSingleton();
  const bm       = await TranscriptionBenchmark.getCurrent();

  const minutesPerTask = bm?.minutesPerTask || 10;
  const ratePerHour    = bm?.ratePerHour    || 2000;

  const now          = new Date();
  const startOfToday = dayKey(now);
  const startOfWeek  = new Date(startOfToday);
  const dow = startOfToday.getUTCDay() || 7;
  startOfWeek.setUTCDate(startOfWeek.getUTCDate() - (dow - 1));
  const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

  const [profileCount, activeClaims, sessions] = await Promise.all([
    TranscriptionProfile.countDocuments({ isActive: true, isTerminated: { $ne: true } }),
    TranscriptionProfile.countDocuments({ currentHolder: { $ne: null } }),
    TranscriptionSession.find({ status: 'approved' })
      .populate('worker',  'name')
      .populate('profile', 'name accountBearerName')
      .sort({ sessionDate: -1 }),
  ]);

  let today = 0, week = 0, month = 0, allTime = 0;
  const dayTrend   = {};
  const accountMap = {};
  const workerMap  = {};

  const bump = (map, key, meta, period, tasks) => {
    if (!map[key]) map[key] = { ...meta, today: 0, week: 0, month: 0, allTime: 0 };
    map[key][period] += tasks;
  };

  sessions.forEach((s) => {
    const d = s.sessionDate || s.returnedAt || s.claimedAt;
    const t = s.effectiveTasks || 0;

    const acc   = typeof s.profile === 'object' && s.profile ? s.profile : null;
    const wk    = typeof s.worker  === 'object' && s.worker  ? s.worker  : null;
    const accId = acc?._id ? acc._id.toString() : 'unknown';
    const wkId  = wk?._id  ? wk._id.toString()  : 'unknown';
    const accMeta = { id: accId, name: acc?.name || 'Unknown' };
    const wkMeta  = { id: wkId,  name: wk?.name  || 'Unknown' };

    allTime += t; bump(accountMap, accId, accMeta, 'allTime', t); bump(workerMap, wkId, wkMeta, 'allTime', t);

    const dd = d ? new Date(d) : null;
    if (dd && !isNaN(dd.getTime())) {
      if (dd >= startOfMonth) { month += t; bump(accountMap, accId, accMeta, 'month', t); bump(workerMap, wkId, wkMeta, 'month', t); }
      if (dd >= startOfWeek)  { week  += t; bump(accountMap, accId, accMeta, 'week',  t); bump(workerMap, wkId, wkMeta, 'week',  t); }
      if (dd >= startOfToday) { today += t; bump(accountMap, accId, accMeta, 'today', t); bump(workerMap, wkId, wkMeta, 'today', t); }
    }

    const key = safeDayStr(d);
    if (key) dayTrend[key] = (dayTrend[key] || 0) + t;
  });

  const finish = (map) => Object.values(map).sort((a, b) => b.month - a.month).slice(0, 12);

  const trend = Object.entries(dayTrend)
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-30)
    .map(([date, tasks]) => ({ date, tasks }));

  const earnings = (tasks) => Math.round(tasks * (minutesPerTask / 60) * ratePerHour);
  const cut      = (tasks) => Math.round(tasks * (minutesPerTask / 60) * ratePerHour * TRANSCRIPTION_ADMIN_CUT_RATE);

  res.json({
    success: true,
    data: {
      totals:   { today, week, month, allTime },
      earnings: { today: earnings(today), week: earnings(week), month: earnings(month), allTime: earnings(allTime) },
      adminCut: {
        rate:    TRANSCRIPTION_ADMIN_CUT_RATE,
        today:   cut(today),
        week:    cut(week),
        month:   cut(month),
        allTime: cut(allTime),
      },
      minutesPerTask,
      ratePerHour,
      maxTasksPerDay: settings.maxTasksPerDay,
      accountCount:   profileCount,
      activeClaims,
      sessionCount:   sessions.length,
      topAccounts:    finish(accountMap),
      topWorkers:     finish(workerMap),
      trend,
    },
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// SHARED VIEWS (user + admin)
// ─────────────────────────────────────────────────────────────────────────────

const getPublicTranscriptionProfiles = asyncHandler(async (req, res) => {
  const userId = req.user._id.toString();

  const profiles = await TranscriptionProfile.find({ isActive: true })
    .populate('currentHolder', 'name profilePhoto')
    .populate('workerPool',    'name')
    .sort({ name: 1 });

  const settings       = await TranscriptionSettings.getSingleton();
  const maxTasksPerDay = settings.maxTasksPerDay;

  const now          = new Date();
  const startOfToday = dayKey(now);
  const startOfWeek  = new Date(startOfToday);
  const dow = startOfToday.getUTCDay() || 7;
  startOfWeek.setUTCDate(startOfWeek.getUTCDate() - (dow - 1));
  const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

  const approved = await TranscriptionSession.find({ status: 'approved' })
    .populate('worker', 'name')
    .select('profile worker effectiveTasks sessionDate returnedAt claimedAt');

  const pending = await TranscriptionSession.find({ status: 'pending' })
    .select('profile tasksLogged effectiveTasks');
  const pendingMap = {};
  pending.forEach((s) => {
    const pid = s.profile ? s.profile.toString() : null;
    if (!pid) return;
    pendingMap[pid] = (pendingMap[pid] || 0) + (s.effectiveTasks || s.tasksLogged || 0);
  });

  const statMap = {};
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
    const t = s.effectiveTasks || 0;

    const b = ensureProfile(pid);
    const w = ensureWorker(b, s.worker);

    b.allTime += t; w.allTime += t;
    if (d >= startOfMonth) { b.month += t; w.month += t; }
    if (d >= startOfWeek)  { b.week  += t; w.week  += t; }
    if (d >= startOfToday) { b.today += t; w.today += t; }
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

    // Only expose credentials to the current holder
    if (!isMine) {
      delete obj.loginDetails;
      delete obj.loginMethod;
      delete obj.accountName;
    }

    const b = statMap[pid] || { today: 0, week: 0, month: 0, allTime: 0, workers: {} };
    obj.today     = b.today;
    obj.thisWeek  = b.week;
    obj.thisMonth = b.month;
    obj.allTime   = b.allTime;

    obj.workerBreakdown = Object.values(b.workers)
      .filter((w) => w.allTime > 0)
      .sort((a, z) => z.allTime - a.allTime);

    obj.maxTasksPerDay = maxTasksPerDay;
    obj.caps = {
      daily:   maxTasksPerDay,
      weekly:  maxTasksPerDay * daysThisWeek,
      monthly: maxTasksPerDay * daysThisMonth,
    };
    obj.pendingTasks = pendingMap[pid] || 0;

    return obj;
  });

  res.json({ success: true, data: enriched });
});

const getMySessions = asyncHandler(async (req, res) => {
  const { week, year, page, limit } = req.query;
  const p = parseInt(page) || 1;
  const l = parseInt(limit) || 20;
  const query = { worker: req.user._id };
  if (week) query.week = parseInt(week);
  if (year) query.year = parseInt(year);

  const sessions = await TranscriptionSession.find(query)
    .populate('profile', 'name accountBearerName')
    .sort({ createdAt: -1 })
    .skip((p - 1) * l)
    .limit(l);

  const total = await TranscriptionSession.countDocuments(query);
  res.json({
    success: true,
    data: sessions,
    pagination: { page: p, pages: Math.ceil(total / l), total },
  });
});

const getMyTranscriptionPayments = asyncHandler(async (req, res) => {
  const payments = await TranscriptionPayment.find({ user: req.user._id })
    .sort({ year: -1, week: -1 });
  res.json({ success: true, data: payments });
});

const getTranscriptionTopEarners = asyncHandler(async (req, res) => {
  const now  = new Date();
  const { week: wq, year: yq } = isoWeekOf(now);
  const w = req.query.week ? parseInt(req.query.week) : wq;
  const y = req.query.year ? parseInt(req.query.year) : yq;

  const agg = await TranscriptionSession.aggregate([
    { $match: { week: w, year: y, status: 'approved' } },
    {
      $group: {
        _id:          '$worker',
        totalTasks:   { $sum: '$effectiveTasks' },
        sessionCount: { $sum: 1 },
        minutesPerTask: { $first: '$minutesPerTask' },
        ratePerHour:    { $first: '$ratePerHour'    },
      },
    },
    { $sort: { totalTasks: -1 } },
    { $limit: 20 },
    { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
    { $unwind: '$user' },
  ]);

  const bm             = await TranscriptionBenchmark.getCurrent();
  const minutesPerTask = bm?.minutesPerTask || 10;
  const ratePerHour    = bm?.ratePerHour    || 2000;
  const myId           = req.user._id.toString();

  const earners = agg.map(function (row, idx) {
    return {
      rank:          idx + 1,
      userId:        row._id,
      name:          row.user.name,
      tasks:         row.totalTasks,
      earnings:      Math.round(row.totalTasks * (minutesPerTask / 60) * ratePerHour),
      sessions:      row.sessionCount,
      isCurrentUser: row._id.toString() === myId,
    };
  });

  res.json({
    success: true,
    data: {
      week: w, year: y, earners,
      minutesPerTask, ratePerHour,
      currentUserEntry: earners.find((e) => e.isCurrentUser) || null,
    },
  });
});

const getTranscriptionDashboard = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const now    = new Date();
  const { week, year, weekStart, weekEnd } = isoWeekOf(now);

  const sessions = await TranscriptionSession.find({ worker: userId, week, year })
    .populate('profile', 'name');

  const approved = sessions.filter((s) => s.status === 'approved');
  const pending  = sessions.filter((s) => s.status === 'pending');
  const active   = sessions.find((s)  => s.status === 'active');

  const totalTasks   = approved.reduce((s, x) => s + x.effectiveTasks, 0);
  const pendingTasks = pending.reduce((s, x)  => s + x.tasksLogged, 0);

  const bm             = await TranscriptionBenchmark.getCurrent();
  const minutesPerTask = bm?.minutesPerTask || 10;
  const ratePerHour    = bm?.ratePerHour    || 2000;

  const earnings        = Math.round(totalTasks   * (minutesPerTask / 60) * ratePerHour);
  const pendingEarnings = Math.round(pendingTasks  * (minutesPerTask / 60) * ratePerHour);

  const lifetimeAgg = await TranscriptionSession.aggregate([
    { $match: { worker: new mongoose.Types.ObjectId(userId), status: 'approved' } },
    { $group: { _id: null, totalTasks: { $sum: '$effectiveTasks' }, count: { $sum: 1 } } },
  ]);
  const lifetimeTasks    = lifetimeAgg[0]?.totalTasks || 0;
  const lifetimeEarnings = Math.round(lifetimeTasks * (minutesPerTask / 60) * ratePerHour);

  const payment = await TranscriptionPayment.findOne({ user: userId, week, year });

  const heldProfile = await TranscriptionProfile.findOne({ currentHolder: userId })
    .select('name accountBearerName claimedAt');

  const settings = await TranscriptionSettings.getSingleton();

  // Daily breakdown for the current week (Mon → today)
  const allThisWeek = await TranscriptionSession.find({
    worker: userId, week, year, status: 'approved',
  });
  const dailyMap = {};
  allThisWeek.forEach((s) => {
    const key = safeDayStr(s.sessionDate || s.returnedAt || s.claimedAt);
    if (key) dailyMap[key] = (dailyMap[key] || 0) + s.effectiveTasks;
  });
  const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const dailyBreakdown = DAY_NAMES.map((day, i) => {
    const d = new Date(weekStart);
    d.setUTCDate(d.getUTCDate() + i);
    const key   = safeDayStr(d);
    const tasks = dailyMap[key] || 0;
    return { day, tasks, earnings: Math.round(tasks * (minutesPerTask / 60) * ratePerHour) };
  });

  res.json({
    success: true,
    data: {
      currentWeek:     { week, year, weekStart, weekEnd },
      totalTasks,
      pendingTasks,
      earnings,
      pendingEarnings,
      minutesPerTask,
      ratePerHour,
      sessionCount:    sessions.length,
      approvedCount:   approved.length,
      pendingCount:    pending.length,
      dailyBreakdown,
      lifetimeTasks,
      lifetimeEarnings,
      payment:         payment || null,
      heldProfile:     heldProfile || null,
      activeSession:   active || null,
      maxTasksPerDay:  settings.maxTasksPerDay,
    },
  });
});

module.exports = {
  getTranscriptionSettings,
  updateTranscriptionSettings,
  createTranscriptionBenchmark,
  getTranscriptionBenchmarks,
  updateTranscriptionBenchmark,
  createTranscriptionProfile,
  getAllTranscriptionProfiles,
  getTranscriptionProfileById,
  updateTranscriptionProfile,
  deleteTranscriptionProfile,
  addWorkerToPool,
  removeWorkerFromPool,
  grantTranscriptionBadge,
  revokeTranscriptionBadge,
  getTranscriptionUsers,
  claimProfile,
  returnProfile,
  forceReturnProfile,
  getAllSessions,
  approveSession,
  rejectSession,
  getTranscriptionPayments,
  markTranscriptionPaymentPaid,
  approveTranscriptionPayment,
  getAllAccountsList,
  getAccountStats,
  getTranscriptionProduction,
  getPublicTranscriptionProfiles,
  getMySessions,
  getMyTranscriptionPayments,
  getTranscriptionTopEarners,
  getTranscriptionDashboard,
};
