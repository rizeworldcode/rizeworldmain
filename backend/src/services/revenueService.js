const { getUnifiedLedger } = require('./transactionService');
const { toMoney, addMoney, subMoney } = require('../utils/money');

function isIncomeEntry(entry) {
  return entry?.type === 'client_payment' || entry?.type === 'income' || entry?.source === 'client_payment';
}

function isSalaryEntry(entry) {
  return entry?.type === 'salary' || entry?.source === 'salary';
}

function isExpenseEntry(entry) {
  return (
    entry?.type === 'salary' ||
    entry?.type === 'other_expenses' ||
    entry?.source === 'salary' ||
    entry?.source === 'other_expenses'
  );
}

/**
 * Pure canonical totals computed from a unified deduplicated ledger array.
 * Keeps integer-paise precision across sums and differences.
 */
function summarizeLedgerEntries(entries = []) {
  let income = 0;
  let expense = 0;
  let salaryPaid = 0;
  let otherExpenses = 0;

  for (const t of entries) {
    const amt = toMoney(t?.amount || 0);
    if (isIncomeEntry(t)) {
      income = addMoney(income, amt);
    } else if (isSalaryEntry(t)) {
      salaryPaid = addMoney(salaryPaid, amt);
      expense = addMoney(expense, amt);
    } else if (isExpenseEntry(t)) {
      otherExpenses = addMoney(otherExpenses, amt);
      expense = addMoney(expense, amt);
    }
  }

  const netRevenue = subMoney(income, expense);
  return {
    totalIncome: income,
    totalExpense: expense,
    totalPaidSalary: salaryPaid,
    totalOtherExpenses: otherExpenses,
    totalRevenue: netRevenue,
  };
}

/**
 * Build chart buckets ('day' = last 7 days, 'week' = last 4 weeks, 'month' = last 12 months)
 * using the canonical unified ledger.
 */
function buildRevenueChartData(entries = [], period = 'month', referenceDate = new Date()) {
  const now = new Date(referenceDate);
  const chartData = [];

  const getEntryDate = (t) => new Date(t?.projectDate || t?.cycleDate || t?.date || t?.createdAt);

  if (period === 'day') {
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      d.setHours(0, 0, 0, 0);
      const nextD = new Date(d);
      nextD.setDate(nextD.getDate() + 1);

      const dayTx = entries.filter((t) => {
        const tDate = getEntryDate(t);
        return !isNaN(tDate.getTime()) && tDate >= d && tDate < nextD;
      });

      const s = summarizeLedgerEntries(dayTx);
      const name = d.toLocaleDateString('en-IN', { weekday: 'short' });
      const label = d.toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
      chartData.push({ name, label, income: s.totalIncome, expense: s.totalExpense, revenue: s.totalIncome, netRevenue: s.totalRevenue });
    }
  } else if (period === 'week') {
    for (let i = 3; i >= 0; i--) {
      const wEnd = new Date(now);
      wEnd.setDate(wEnd.getDate() - i * 7);
      wEnd.setHours(23, 59, 59, 999);
      const wStart = new Date(wEnd);
      wStart.setDate(wStart.getDate() - 6);
      wStart.setHours(0, 0, 0, 0);

      const weekTx = entries.filter((t) => {
        const tDate = getEntryDate(t);
        return !isNaN(tDate.getTime()) && tDate >= wStart && tDate <= wEnd;
      });

      const s = summarizeLedgerEntries(weekTx);
      const label = `${wStart.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} - ${wEnd.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`;
      chartData.push({ name: label, label, income: s.totalIncome, expense: s.totalExpense, revenue: s.totalIncome, netRevenue: s.totalRevenue });
    }
  } else {
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    for (let i = 5; i >= 0; i--) {
      const target = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const monthIndex = target.getMonth();
      const year = target.getFullYear();

      const monthTx = entries.filter((t) => {
        const tDate = getEntryDate(t);
        return !isNaN(tDate.getTime()) && tDate.getMonth() === monthIndex && tDate.getFullYear() === year;
      });

      const s = summarizeLedgerEntries(monthTx);
      const name = monthNames[monthIndex];
      const label = target.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
      chartData.push({ name, label, income: s.totalIncome, expense: s.totalExpense, revenue: s.totalIncome, netRevenue: s.totalRevenue });
    }
  }

  return chartData;
}

/**
 * Fetch canonical revenue totals and period analytics from the unified ledger.
 */
async function getCanonicalRevenueAnalytics(period = 'month') {
  const validPeriods = ['day', 'week', 'month'];
  const selectedPeriod = validPeriods.includes(period) ? period : 'month';
  const allTransactions = await getUnifiedLedger();
  const totals = summarizeLedgerEntries(allTransactions);
  const chartData = buildRevenueChartData(allTransactions, selectedPeriod);

  return {
    period: selectedPeriod,
    ...totals,
    chartData,
  };
}

/**
 * Fetch canonical revenue summary totals matching getCanonicalRevenueAnalytics.
 */
async function getCanonicalRevenueTotals() {
  const allTransactions = await getUnifiedLedger();
  return summarizeLedgerEntries(allTransactions);
}

module.exports = {
  isIncomeEntry,
  isSalaryEntry,
  isExpenseEntry,
  summarizeLedgerEntries,
  buildRevenueChartData,
  getCanonicalRevenueAnalytics,
  getCanonicalRevenueTotals,
};
