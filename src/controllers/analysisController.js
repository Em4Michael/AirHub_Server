const Analysis = require('../models/Analysis');
const { asyncHandler, ApiError } = require('../middleware/errorHandler');
const analysis = require('../lib/raterAnalysis');

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const dailyLimit = () => Number(process.env.ANALYSIS_DAILY_LIMIT || 20);

const clean = (value, max) => String(value || '').trim().slice(0, max);

function parseInput(body) {
  if (body.practiceConfirmed !== true) {
    throw new ApiError('Confirm that this is practice material, not a live rating task.', 400);
  }
  const input = {
    mode: body.mode,
    query: clean(body.query, 500),
    url: clean(body.url, 250),
    locale: clean(body.locale, 60),
    userLocation: clean(body.userLocation, 120),
    resultType: clean(body.resultType, 60),
    text: clean(body.text, 20000),
  };
  if (!['needs_met', 'page_quality', 'both'].includes(input.mode)) throw new ApiError('Choose what to analyse.', 400);
  if (input.url && !/^https?:\/\//i.test(input.url)) throw new ApiError('The URL must start with http:// or https://', 400);

  if (body.image) {
    const { mediaType, data } = body.image;
    if (!IMAGE_TYPES.includes(mediaType) || typeof data !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(data)) {
      throw new ApiError('Upload a PNG, JPEG or WebP image.', 400);
    }
    if (data.length * 0.75 > MAX_IMAGE_BYTES) throw new ApiError('The image must be 4 MB or smaller.', 400);
    input.image = { mediaType, data };
  }

  if (input.mode !== 'page_quality' && !input.query && !input.image) {
    throw new ApiError('Needs Met needs a query (typed, or visible in the screenshot).', 400);
  }
  if (!input.url && !input.text && !input.image && input.mode !== 'needs_met') {
    throw new ApiError('Page Quality needs a URL, pasted text or a screenshot.', 400);
  }
  return input;
}

const create = asyncHandler(async (req, res) => {
  const input = parseInput(req.body);
if (!process.env.XAI_API_KEY) throw new ApiError('Analysis is not set up: XAI_API_KEY is missing.', 503);

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const used = await Analysis.countDocuments({ user: req.user._id, createdAt: { $gte: since }, status: { $ne: 'failed' } });
  if (used >= dailyLimit()) throw new ApiError(`You have used all ${dailyLimit()} analyses for the last 24 hours.`, 429);

  const { image, ...fields } = input;
  const record = await Analysis.create({ ...fields, hadImage: Boolean(image), user: req.user._id });
  try {
    Object.assign(record, await analysis.runAnalysis(input), { status: 'done' });
    await record.save();
  } catch (error) {
    console.error('Analysis failed:', error.status || '', error.message);
    record.status = 'failed';
    await record.save();
    throw new ApiError('The analysis could not be completed. Please try again.', 502);
  }
  res.status(201).json({ success: true, data: record });
});

const list = asyncHandler(async (req, res) => {
  const items = await Analysis.find({ user: req.user._id, status: 'done' })
    .sort({ createdAt: -1 })
    .limit(30)
    .select('mode query url createdAt hadImage');
  res.json({ success: true, data: items });
});

const read = asyncHandler(async (req, res) => {
  const item = await Analysis.findOne({ _id: req.params.id, user: req.user._id });
  if (!item) throw new ApiError('Not found.', 404);
  res.json({ success: true, data: item });
});

module.exports = { create, list, read, parseInput };
