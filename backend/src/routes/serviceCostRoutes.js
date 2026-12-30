const express = require('express');
const router = express.Router();
const {
  getServiceCosts,
  updateServiceCosts,
} = require('../controllers/serviceCostController');
const { protect, restrictTo } = require('../middleware/authMiddleware');

router.use(protect);

// Accessible by authenticated staff and admin so client forms can read configured rates
router.get('/', getServiceCosts);

// Only authenticated admins can update costs
router.put('/', restrictTo('admin'), updateServiceCosts);

module.exports = router;
