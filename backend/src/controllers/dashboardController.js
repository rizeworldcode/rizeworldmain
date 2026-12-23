const dashboardService = require('../services/dashboardService');

exports.getDashboardStats = async (req, res) => {
  try {
    const responseData = await dashboardService.getDashboardStatsData();

    res.status(200).json({
      success: true,
      data: responseData,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching dashboard stats',
    });
  }
};

exports.getRevenueAnalytics = async (req, res) => {
  try {
    const responseData = await dashboardService.getRevenueAnalyticsData(req.query.period);

    res.status(200).json({
      success: true,
      data: responseData,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching revenue analytics',
    });
  }
};
