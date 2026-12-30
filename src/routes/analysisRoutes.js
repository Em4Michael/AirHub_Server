const router = require('express').Router();
const { protect } = require('../middleware/auth');
const c = require('../controllers/analysisController');

router.use(protect);
router.post('/', c.create);
router.get('/', c.list);
router.get('/:id', c.read);

module.exports = router;
