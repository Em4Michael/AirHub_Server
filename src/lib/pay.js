const money = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Rate history: the latest rate whose effectiveFrom is on or before the period start. */
function rateFor(rates, periodStart) {
  const match = rates
    .filter((r) => r.effectiveFrom <= periodStart)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  return match ? match.hourlyRate : null;
}

/** Totals for one rater in one period. Only approved logs are paid. */
function summarise(logs, hourlyRate) {
  const approved = logs.filter((l) => l.status === 'approved');
  const hours = money(approved.reduce((s, l) => s + (l.adminHours ?? l.hours), 0));
  const avgQuality = approved.length
    ? money(approved.reduce((s, l) => s + (l.adminQuality ?? l.quality), 0) / approved.length)
    : 0;
  return {
    hours,
    avgQuality,
    approvedCount: approved.length,
    pendingCount: logs.filter((l) => l.status === 'pending').length,
    pendingHours: money(logs.filter((l) => l.status === 'pending').reduce((s, l) => s + l.hours, 0)),
    base: money(hours * (hourlyRate || 0)),
  };
}

module.exports = { money, rateFor, summarise };
