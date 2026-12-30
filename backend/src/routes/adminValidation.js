const express = require("express");
const router = express.Router();

const {
    admin_login,
    admin_logout,
    sendOtpTOadmin,
    verifyOtp,
    admin_forgatePassword,
    getAllSubAdmins,
    createSubAdmin,
    updateSubAdmin,
    deleteSubAdmin,
    changeAdminPassword,
} = require("../controllers/adminValidation");

const user_auth = require("../middleware/authMiddleware");
const { createRateLimiter } = require("../middleware/rateLimiter");

const loginLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: "Too many login attempts. Please try again later.",
});

const sendOtpLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: "Too many OTP requests. Please try again later.",
});

const verifyOtpLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: "Too many OTP verification attempts. Please try again later.",
});

const resetPasswordLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: "Too many password reset attempts. Please try again later.",
});

router.post("/admin_login", loginLimiter, admin_login);
router.post("/admin_logout", user_auth.protect, admin_logout);
router.post("/sendOtpTOadmin", sendOtpLimiter, sendOtpTOadmin);
router.post("/verifyOtp", verifyOtpLimiter, verifyOtp);
router.post("/admin_forgatePassword", resetPasswordLimiter, admin_forgatePassword);

// Password change for authenticated admin (invalidates all other sessions)
router.post("/admin/change-password", user_auth.protect, user_auth.requireAdmin, changeAdminPassword);

// Sub-admin management routes (Strictly Super Admin only)
router.get("/admin-users", user_auth.protect, user_auth.requireSuperAdmin, getAllSubAdmins);
router.post("/admin-users", user_auth.protect, user_auth.requireSuperAdmin, createSubAdmin);
router.put("/admin-users/:id", user_auth.protect, user_auth.requireSuperAdmin, updateSubAdmin);
router.delete("/admin-users/:id", user_auth.protect, user_auth.requireSuperAdmin, deleteSubAdmin);

module.exports = router;
