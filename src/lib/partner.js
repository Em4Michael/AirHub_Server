const { money, rateFor, summarise } = require('./pay');

const FEE_PERCENT = 10; // operational fee, taken from the money received

/**
 * money received - fee - rater's pay = profit.
 * Partners take their percentage of the profit (nothing if there is a loss).
 * Admin keeps the fee and whatever profit is left, and carries any loss.
 */
function split(amount, raterPay, partners, feePercent = FEE_PERCENT) {
  const fee = money((amount * feePercent) / 100);
  const profit = money(amount - fee - raterPay);
  const shares = partners.map((p) => ({ user: p.user, percent: p.percent, amount: money((Math.max(0, profit) * p.percent) / 100) }));
  const partnerTotal = money(shares.reduce((s, p) => s + p.amount, 0));
  return { fee, profit, shares, partnerTotal, adminEarnings: money(amount - raterPay - partnerTotal) };
}

/** Income records with the rater's pay and everyone's share worked out. */
async function ledger(filter = {}) {
  const Income = require('../models/RaterIncome');
  const TimeLog = require('../models/RaterTimeLog');
  const Payout = require('../models/RaterPayout');
  const PaySettings = require('../models/RaterPaySettings');

  const [incomes, settings] = await Promise.all([
    Income.find(filter).sort({ periodStart: -1 }).populate('profile', 'label holder').lean(),
    PaySettings.findById('pay'),
  ]);

  return Promise.all(
    incomes
      .filter((i) => i.profile)
      .map(async (income) => {
        const holder = income.profile.holder;
        const payout = await Payout.findOne({ user: holder, periodStart: income.periodStart }).lean();
        // Once paid, use what was actually paid (bonus included). Before that, approved hours.
        let raterPay = payout?.total;
        if (!payout) {
          const logs = await TimeLog.find({ worker: holder, date: { $gte: income.periodStart, $lte: income.periodEnd } }).lean();
          raterPay = summarise(logs, settings ? rateFor(settings.rates, income.periodStart) : 0).base;
        }
        return {
          _id: income._id,
          profileId: income.profile._id,
          profile: income.profile.label,
          periodStart: income.periodStart,
          periodEnd: income.periodEnd,
          reference: income.reference,
          amount: income.amount,
          raterPay,
          paid: Boolean(payout),
          ...split(income.amount, raterPay, income.partners, income.feePercent),
        };
      }),
  );
}

const totalsOf = (rows) =>
  Object.fromEntries(
    ['amount', 'fee', 'raterPay', 'partnerTotal', 'adminEarnings'].map((key) => [key, money(rows.reduce((s, r) => s + r[key], 0))]),
  );

module.exports = { FEE_PERCENT, split, ledger, totalsOf };