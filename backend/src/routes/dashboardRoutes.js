const express = require('express');
const router = express.Router();
const dashboardController = require('../controllers/dashboardController');
const { protect, requirePermission } = require('../middleware/authMiddleware');

router.use(protect, requirePermission('dashboard'));

router.get('/stats', dashboardController.getDashboardStats);
router.get('/revenue-analytics', dashboardController.getRevenueAnalytics);
router.get('/salary-summary', dashboardController.getDashboardSalarySummary);

module.exports = router;
