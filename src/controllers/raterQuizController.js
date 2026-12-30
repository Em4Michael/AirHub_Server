const Quiz = require('../models/RaterQuiz');
const Answer = require('../models/RaterQuizAnswer');
const { asyncHandler, ApiError } = require('../middleware/errorHandler');

const isAdmin = (user) => ['admin', 'superadmin'].includes(user.role);
const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const isRating = (n) => Number.isInteger(n) && n >= 0 && n <= 8;
const isFinal = (n) => Number.isInteger(n) && n >= -3 && n <= 3;

/** Which ratings each question type asks for. */
const fieldsFor = (type) =>
  ({ needs_met: ['needsMet'], page_quality: ['pageQuality'], side_by_side: ['needsMet', 'pageQuality'] })[type];

function parseQuiz(body) {
  const type = body.type;
  if (!fieldsFor(type)) throw new ApiError('Choose the question type.', 400);

  const results = (list, side) => {
    if (!Array.isArray(list) || list.length < 1 || list.length > 10) {
      throw new ApiError(`Add between 1 and 10 results${side}.`, 400);
    }
    return list.map((item) => {
      const out = {
        title: clean(item?.title, 200),
        url: clean(item?.url, 500),
        snippet: clean(item?.snippet, 1500),
        note: clean(item?.note, 100),
      };
      if (!out.title) throw new ApiError('Every result needs a title.', 400);
      if (out.url && !/^https?:\/\//i.test(out.url)) throw new ApiError('A URL must start with http:// or https://', 400);
      for (const field of fieldsFor(type)) {
        if (!isRating(item[field])) throw new ApiError('Set the correct rating for every result.', 400);
        out[field] = item[field];
      }
      return out;
    });
  };

  const side = type === 'side_by_side';
  const quiz = {
    type,
    title: clean(body.title, 150),
    query: clean(body.query, 500),
    locale: clean(body.locale, 60),
    userLocation: clean(body.userLocation, 120),
    instructions: clean(body.instructions, 3000),
    explanation: clean(body.explanation, 5000),
    published: body.published === true,
    left: results(body.left, side ? ' on the left' : ''),
    right: side ? results(body.right, ' on the right') : [],
    finalAnswer: undefined,
  };
  if (!quiz.title) throw new ApiError('Give the question a title.', 400);
  if (type !== 'page_quality' && !quiz.query) throw new ApiError('Enter the query.', 400);
  if (side) {
    if (!isFinal(body.finalAnswer)) throw new ApiError('Set the correct side by side rating.', 400);
    quiz.finalAnswer = body.finalAnswer;
  }
  return quiz;
}

/** Checks an attempt is complete and marks it against the answer key. */
function mark(quiz, body) {
  const score = { exact: 0, close: 0, total: 0 };
  const count = (given, correct) => {
    score.total += 1;
    if (given === correct) score.exact += 1;
    else if (Math.abs(given - correct) === 1) score.close += 1;
  };
  const side = quiz.type === 'side_by_side';

  const ratings = (given, key) => {
    if (!Array.isArray(given) || given.length !== key.length) throw new ApiError('Rate every result.', 400);
    return key.map((correct, i) => {
      const out = { reason: clean(given[i]?.reason, 2000) };
      for (const field of fieldsFor(quiz.type)) {
        if (!isRating(given[i]?.[field])) throw new ApiError('Rate every result.', 400);
        out[field] = given[i][field];
        count(out[field], correct[field]);
      }
      // In side by side one reason for the final rating is enough.
      if (!side && !out.reason) throw new ApiError('Give a reason for each rating.', 400);
      return out;
    });
  };

  const attempt = { left: ratings(body.left, quiz.left), right: side ? ratings(body.right, quiz.right) : [], score };
  if (side) {
    attempt.finalReason = clean(body.finalReason, 2000);
    if (!isFinal(body.final)) throw new ApiError('Choose the side by side rating.', 400);
    if (!attempt.finalReason) throw new ApiError('Give a reason for your side by side rating.', 400);
    attempt.final = body.final;
    count(body.final, quiz.finalAnswer);
  }
  return attempt;
}

/** The question without the answer key, for someone who has not answered yet. */
function hideKey(quiz) {
  const strip = ({ needsMet, pageQuality, ...rest }) => rest;
  const { finalAnswer, explanation, createdBy, left, right, ...rest } = quiz;
  return { ...rest, left: left.map(strip), right: right.map(strip) };
}

async function findOpen(id, user) {
  const quiz = await Quiz.findById(id).lean();
  if (!quiz || (!quiz.published && !isAdmin(user))) throw new ApiError('Question not found.', 404);
  return quiz;
}

// ── Raters ──────────────────────────────────────────────────────────────────
const list = asyncHandler(async (req, res) => {
  const [quizzes, mine] = await Promise.all([
    Quiz.find({ published: true }).sort({ createdAt: -1 }).select('title type createdAt').lean(),
    Answer.find({ user: req.user._id }).select('quiz score').lean(),
  ]);
  const scores = new Map(mine.map((a) => [String(a.quiz), a.score]));
  res.json({ success: true, data: quizzes.map((q) => ({ ...q, score: scores.get(String(q._id)) || null })) });
});

const read = asyncHandler(async (req, res) => {
  const quiz = await findOpen(req.params.id, req.user);
  const answer = await Answer.findOne({ quiz: quiz._id, user: req.user._id }).lean();
  res.json({ success: true, data: { quiz: answer ? quiz : hideKey(quiz), answer } });
});

const submit = asyncHandler(async (req, res) => {
  const quiz = await findOpen(req.params.id, req.user);
  const taken = () => new ApiError('You have already answered this question.', 409);
  if (await Answer.exists({ quiz: quiz._id, user: req.user._id })) throw taken();
  try {
    const answer = await Answer.create({ ...mark(quiz, req.body), quiz: quiz._id, user: req.user._id });
    res.status(201).json({ success: true, data: { quiz, answer } });
  } catch (error) {
    if (error.code === 11000) throw taken();
    throw error;
  }
});

// ── Admin ───────────────────────────────────────────────────────────────────
const adminList = asyncHandler(async (req, res) => {
  const [quizzes, counts] = await Promise.all([
    Quiz.find().sort({ createdAt: -1 }).select('title type published createdAt').lean(),
    Answer.aggregate([{ $group: { _id: '$quiz', count: { $sum: 1 } } }]),
  ]);
  const byQuiz = new Map(counts.map((c) => [String(c._id), c.count]));
  res.json({ success: true, data: quizzes.map((q) => ({ ...q, answers: byQuiz.get(String(q._id)) || 0 })) });
});

const adminRead = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.id).lean();
  if (!quiz) throw new ApiError('Question not found.', 404);
  const answers = await Answer.find({ quiz: quiz._id }).sort({ createdAt: -1 }).populate('user', 'name email').lean();
  res.json({ success: true, data: { quiz, answers } });
});

const create = asyncHandler(async (req, res) => {
  const quiz = await Quiz.create({ ...parseQuiz(req.body), createdBy: req.user._id });
  res.status(201).json({ success: true, data: quiz });
});

const update = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.id);
  if (!quiz) throw new ApiError('Question not found.', 404);
  // Publishing and hiding are always allowed. Changing the question after people
  // have answered it would make their marks wrong.
  if (Object.keys(req.body).join() === 'published') {
    quiz.published = req.body.published === true;
  } else {
    if (await Answer.exists({ quiz: quiz._id })) {
      throw new ApiError('People have answered this question, so it cannot be edited. Create a new one.', 409);
    }
    quiz.set(parseQuiz(req.body));
  }
  await quiz.save();
  res.json({ success: true, data: quiz });
});

const remove = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findByIdAndDelete(req.params.id);
  if (!quiz) throw new ApiError('Question not found.', 404);
  await Answer.deleteMany({ quiz: quiz._id });
  res.json({ success: true });
});

/** Removes one attempt so that person can try again. */
const removeAnswer = asyncHandler(async (req, res) => {
  const answer = await Answer.findByIdAndDelete(req.params.id);
  if (!answer) throw new ApiError('Answer not found.', 404);
  res.json({ success: true });
});

module.exports = { list, read, submit, adminList, adminRead, create, update, remove, removeAnswer, mark, parseQuiz };