// Two-week pay periods. Dates are plain "YYYY-MM-DD" strings so that no
// server or browser time zone can move a day into another period.
const DAY = 86_400_000;
const PERIOD_DAYS = 14;

const toMs = (s) => Date.parse(`${s}T00:00:00Z`);
const toStr = (ms) => new Date(ms).toISOString().slice(0, 10);

const isDateString = (s) =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(toMs(s)) && toStr(toMs(s)) === s;

const isSunday = (s) => isDateString(s) && new Date(toMs(s)).getUTCDay() === 0;
const addDays = (s, n) => toStr(toMs(s) + n * DAY);

/** The Sunday that starts the week containing `date`. */
const weekStart = (date) => addDays(date, -new Date(toMs(date)).getUTCDay());

/** The period containing `date`, or null if it is before the first period. */
function periodFor(anchor, date) {
  const days = Math.round((toMs(date) - toMs(anchor)) / DAY);
  if (days < 0) return null;
  const start = addDays(anchor, Math.floor(days / PERIOD_DAYS) * PERIOD_DAYS);
  return { start, end: addDays(start, PERIOD_DAYS - 1), secondWeekStart: addDays(start, 7) };
}

/** Periods from the current one back to the first, newest first. */
function listPeriods(anchor, today, limit = 26) {
  const out = [];
  let p = periodFor(anchor, today);
  while (p && out.length < limit) {
    out.push(p);
    p = periodFor(anchor, addDays(p.start, -1));
  }
  return out;
}

const today = (timeZone = process.env.PAY_TIMEZONE || 'America/New_York') =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

module.exports = { isDateString, isSunday, addDays, weekStart, periodFor, listPeriods, today };