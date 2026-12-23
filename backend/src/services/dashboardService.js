const Client = require('../models/Client');
const Staff = require('../models/Staff');
const cache = require('../utils/cache');
const revenueService = require('./revenueService');

/**
 * Canonical dashboard statistics composer.
 * Uses revenueService (unified deduplicated ledger) so Overview KPIs
 * reconcile directly with Revenue Analytics and Wallet totals.
 */
async function getDashboardStatsData() {
  return cache.fetchOrCompute(
    'dashboard:stats',
    async () => {
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const todayEnd = new Date(todayStart);
      todayEnd.setDate(todayEnd.getDate() + 1);

      const [totalClients, activeStaff, revenueTotals] = await Promise.all([
        Client.countDocuments(),
        Staff.find({ isRemoved: { $ne: true } }).select({ work: { $slice: -5 } }).lean(),
        revenueService.getCanonicalRevenueTotals(),
      ]);

      const totalProjects = totalClients;
      const totalStaff = activeStaff.length;
      let staffWithWorkCount = 0;

      activeStaff.forEach((staff) => {
        const todayWork = (staff.work || []).find((w) => {
          const workDate = new Date(w.date);
          return workDate >= todayStart && workDate < todayEnd;
        });
        if (todayWork && todayWork.tasks && todayWork.tasks.length > 0) {
          staffWithWorkCount++;
        }
      });

      const todayAssignedWork = `${staffWithWorkCount}/${totalStaff}`;

      return {
        totalClients,
        totalProjects,
        totalRevenue: revenueTotals.totalRevenue,
        todayAssignedWork,
        totalClientRevenue: revenueTotals.totalIncome,
        totalReceived: revenueTotals.totalIncome,
        totalPaidSalary: revenueTotals.totalPaidSalary,
        totalExpense: revenueTotals.totalExpense,
      };
    },
    60
  );
}

async function getRevenueAnalyticsData(period) {
  const validPeriods = ['day', 'week', 'month'];
  const selectedPeriod = validPeriods.includes(period) ? period : 'month';
  const cacheKey = `dashboard:revenue:${selectedPeriod}`;

  return cache.fetchOrCompute(
    cacheKey,
    () => revenueService.getCanonicalRevenueAnalytics(selectedPeriod),
    60
  );
}

module.exports = {
  getDashboardStatsData,
  getRevenueAnalyticsData,
};
