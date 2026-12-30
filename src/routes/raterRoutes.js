const router = require('express').Router();
const { protect, authorize } = require('../middleware/auth');
const own = require('../controllers/raterController');
const manage = require('../controllers/raterAdminController');
const analysis = require('../controllers/raterAnalysisController');
const { usage } = require('../controllers/raterUsageController');
const quiz = require('../controllers/raterQuizController');
const partner = require('../controllers/raterPartnerController');

const isAdmin = (user) => ['admin', 'superadmin'].includes(user.role);

/** Access is granted per user by an admin, like the Transcription badge. */
const needsAccess = (req, res, next) =>
  req.user.usraterBadge || isAdmin(req.user)
    ? next()
    : res.status(403).json({ success: false, message: 'You do not have US Rater access yet. Ask an admin.' });

router.use(protect);

// A rater's own time and pay.
router.get('/summary', authorize('user'), needsAccess, own.summary);
router.post('/logs', authorize('user'), needsAccess, own.createLog);
router.delete('/logs/:id', authorize('user'), needsAccess, own.deleteLog);
router.get('/payouts', authorize('user'), own.myPayouts);

// Weekly leaderboard.
router.get('/top-raters', needsAccess, own.topRaters);

// Rating practice.
router.post('/analysis', needsAccess, analysis.create);
router.get('/analysis', needsAccess, analysis.list);
router.get('/analysis/:id', needsAccess, analysis.read);

// A partner's own earnings. The controller checks the partner badge.
router.get('/partner', partner.mine);

// Quiz.
router.get('/quizzes', needsAccess, quiz.list);
router.get('/quizzes/:id', needsAccess, quiz.read);
router.post('/quizzes/:id/answer', needsAccess, quiz.submit);

// Admin: access and time review.
const admin = authorize('admin', 'superadmin');
router.get('/admin/users', admin, manage.listRaters);
router.post('/admin/users/:userId/badge', admin, manage.setAccess(true));
router.delete('/admin/users/:userId/badge', admin, manage.setAccess(false));
router.get('/admin/overview', admin, manage.overview);
router.get('/admin/logs', admin, manage.listLogs);
router.put('/admin/logs/:id', admin, manage.vetLog);
router.get('/admin/profiles', admin, partner.profiles);
router.get('/admin/quizzes', admin, quiz.adminList);
router.post('/admin/quizzes', admin, quiz.create);
router.get('/admin/quizzes/:id', admin, quiz.adminRead);
router.put('/admin/quizzes/:id', admin, quiz.update);
router.delete('/admin/quizzes/:id', admin, quiz.remove);
router.delete('/admin/quiz-answers/:id', admin, quiz.removeAnswer);

// Super admin: pay schedule, rate and payroll.
const owner = authorize('superadmin');
router.get('/super/settings', owner, manage.readSettings);
router.get('/super/usage', owner, usage);
router.put('/super/schedule', owner, manage.saveSchedule);
router.put('/super/rate', owner, manage.setRate);
router.get('/super/people', owner, partner.people);
router.post('/super/people/:userId/partner', owner, partner.setPartnerBadge(true));
router.delete('/super/people/:userId/partner', owner, partner.setPartnerBadge(false));
router.post('/super/profiles', owner, partner.createProfile);
router.put('/super/profiles/:id', owner, partner.updateProfile);
router.post('/super/profiles/:id/income', owner, partner.saveIncome);
router.delete('/super/income/:id', owner, partner.removeIncome);
router.get('/super/periods/:start', owner, manage.payroll);
router.post('/super/periods/:start/pay', owner, manage.pay);
router.post('/super/bonuses', owner, manage.addBonus);
router.delete('/super/bonuses/:userId', owner, manage.resetBonuses);

module.exports = router;