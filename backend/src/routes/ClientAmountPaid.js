const express = require("express");
const router = express.Router();
const bookingController = require("../controllers/ClientAmountPaid");
const { protect, requirePermission } = require("../middleware/authMiddleware");

// Record client payment
router.post(
  "/clientPayment/:clientId",
  protect,
  requirePermission("clients", { allowStaffRoles: ["admin", "data analyst"] }),
  bookingController.updateClientPaidAmount
);

module.exports = router;
