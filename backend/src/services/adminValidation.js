const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const axios = require("axios");
const admin_model = require("../models/adminModel");
const cache = require("../utils/cache");
const socketUtil = require("../../socket");
const {
    signAuthToken,
    signPasswordResetToken,
    verifyPasswordResetToken,
    hashToken,
    timingSafeCompare,
} = require("../utils/jwtConfig");

const ALLOWED_SUBADMIN_PERMISSIONS = new Set([
    "dashboard",
    "todayWork",
    "staffDetail",
    "addStaff",
    "removedEmployees",
    "hiring",
    "clients",
    "companyLeads",
    "wallet",
    "costs",
    "salesTracking",
    "salesPhotos",
    "visitingCards",
    "salarySheet",
]);

function isCallerSuperAdmin(req) {
    return req?.role === "admin" && req?.adminRole === "superadmin" && req?.user?.isActive !== false;
}

function validateSubAdminPermissions(permissions) {
    if (!Array.isArray(permissions)) {
        return { valid: false, message: "Permissions must be an array" };
    }
    const cleaned = [];
    for (const perm of permissions) {
        if (typeof perm !== "string" || !ALLOWED_SUBADMIN_PERMISSIONS.has(perm)) {
            return {
                valid: false,
                message: `Invalid or unauthorized permission key: ${String(perm)}`,
            };
        }
        if (!cleaned.includes(perm)) {
            cleaned.push(perm);
        }
    }
    return { valid: true, permissions: cleaned };
}

const sendOTP = async (email, otp) => {
    const response = await axios.post(
        "https://api.brevo.com/v3/smtp/email",
        {
            sender: { email: "rizeworldcode@gmail.com", name: "RizeWorld" },
            to: [{ email: email }],
            subject: "Password Reset Verification Code",
            textContent: `Dear User,
Your verification code is: ${otp}
This code is valid for 10 minutes.
If you did not request a password reset, please ignore this email.
Thank you, RizeWorld Team`,
        },
        {
            headers: {
                "api-key": process.env.BREVO_API_KEY,
                "Content-Type": "application/json",
            },
        }
    );
    return response.data;
};

exports.admin_login = async (req, res) => {
    try {
        const { frontend_password, frontend_email } = req.body;

        if (!frontend_email || !frontend_password) {
            return {
                success: false,
                statusCode: 400,
                message: "Email and password are required",
            };
        }

        const normalizedEmail = String(frontend_email).toLowerCase().trim();
        const existingAdmin = await admin_model.findOne({ email: normalizedEmail });

        if (!existingAdmin) {
            return {
                success: false,
                statusCode: 401,
                message: "Invalid email or password",
            };
        }

        if (existingAdmin.isActive === false) {
            return {
                success: false,
                statusCode: 403,
                message: "This account has been deactivated. Please contact the administrator.",
            };
        }

        const isPasswordValid = await bcrypt.compare(frontend_password, existingAdmin.password);
        if (!isPasswordValid) {
            return {
                success: false,
                statusCode: 401,
                message: "Invalid email or password",
            };
        }

        const token = signAuthToken({ id: existingAdmin._id, role: "admin" }, "30d");
        res.cookie("token", token);

        const authKeyInsertion = await admin_model.findOneAndUpdate(
            { _id: existingAdmin._id },
            { auth_key: `session:${hashToken(token)}` },
            { new: true }
        );

        if (!authKeyInsertion) {
            return { success: false, statusCode: 500, message: "Session update failed" };
        }

        const isSuperAdmin =
            existingAdmin.role === "superadmin" ||
            (!existingAdmin.role && (!existingAdmin.permissions || existingAdmin.permissions.length === 0));

        return {
            message: "User logged in successfully",
            success: true,
            token: token,
            userId: existingAdmin._id,
            user: {
                id: existingAdmin._id,
                _id: existingAdmin._id,
                email: existingAdmin.email,
                name: existingAdmin.name || "Admin User",
                role: isSuperAdmin ? "superadmin" : "subadmin",
                permissions: isSuperAdmin ? ["all"] : (existingAdmin.permissions || []),
            },
        };
    } catch (error) {
        console.error("admin_login error:", error.message);
        return {
            message: "Authentication failed",
            success: false,
            statusCode: 500,
        };
    }
};

exports.sendOtpTOadmin = async (req, res) => {
    const rawEmail = req.body?.email;
    if (!rawEmail || typeof rawEmail !== "string") {
        return {
            message: "Email is required",
            success: false,
            statusCode: 400,
        };
    }

    const email = rawEmail.toLowerCase().trim();
    const genericSuccess = {
        message: "If an active admin account exists with this email, a verification code has been sent.",
        success: true,
    };

    try {
        const adminData = await admin_model.findOne({ email });
        if (!adminData || adminData.isActive === false) {
            return genericSuccess;
        }

        // Generate 4-digit cryptographic OTP compatible with UI input (maxLength=4) and store SHA-256 hash
        const otp = crypto.randomInt(1000, 10000).toString();
        const otpHash = hashToken(otp);
        const otpExpiry = Date.now() + 10 * 60 * 1000; // 10 minutes

        await admin_model.findOneAndUpdate(
            { _id: adminData._id },
            {
                $set: {
                    otp: otpHash,
                    otpExpiry: otpExpiry,
                },
            },
            { new: true }
        );

        const otpSend = await sendOTP(email, otp);
        if (!otpSend) {
            return {
                message: "Failed to send verification code",
                success: false,
                statusCode: 500,
            };
        }

        return genericSuccess;
    } catch (error) {
        console.error("sendOtpTOadmin error:", error.message);
        return {
            message: "Failed to send verification code",
            success: false,
            statusCode: 500,
        };
    }
};

exports.verifyOtp = async (req, res) => {
    const rawEmail = req.body?.email;
    const rawOtp = req.body?.otp;

    try {
        if (!rawEmail || !rawOtp) {
            return {
                message: "Invalid or expired OTP",
                success: false,
                statusCode: 400,
            };
        }

        const email = String(rawEmail).toLowerCase().trim();
        const otpInput = String(rawOtp).trim();

        const user = await admin_model.findOne({ email });
        if (!user || user.isActive === false || !user.otp || !user.otpExpiry) {
            return {
                message: "Invalid or expired OTP",
                success: false,
                statusCode: 401,
            };
        }

        if (user.otpExpiry < Date.now()) {
            // Clear expired OTP
            await admin_model.updateOne({ _id: user._id }, { $unset: { otp: "", otpExpiry: "" } });
            return {
                message: "Invalid or expired OTP",
                success: false,
                statusCode: 401,
            };
        }

        const expectedHash = hashToken(otpInput);
        if (!timingSafeCompare(expectedHash, String(user.otp))) {
            return {
                message: "Invalid or expired OTP",
                success: false,
                statusCode: 401,
            };
        }

        // Single-use OTP: invalidate OTP immediately and issue a dedicated short-lived reset token
        const resetJti = crypto.randomBytes(24).toString("hex");
        const resetToken = signPasswordResetToken(
            { id: user._id, email: user.email, jti: resetJti },
            "10m"
        );

        await admin_model.findOneAndUpdate(
            { _id: user._id },
            {
                $set: { auth_key: `reset:${hashToken(resetJti)}` },
                $unset: { otp: "", otpExpiry: "" },
            },
            { new: true }
        );

        return {
            resetToken,
            token: resetToken,
            message: "OTP verified successfully",
            success: true,
        };
    } catch (error) {
        console.error("verifyOtp error:", error.message);
        return {
            message: "OTP verification failed",
            success: false,
            statusCode: 500,
        };
    }
};

exports.admin_forgatePassword = async (req, res) => {
    const { newPassword, email } = req.body || {};
    const authHeader = req.headers?.authorization;
    const headerToken =
        authHeader && authHeader.startsWith("Bearer ") ? authHeader.split(" ")[1] : null;
    const resetToken = req.body?.resetToken || headerToken;

    try {
        if (!newPassword || typeof newPassword !== "string" || newPassword.trim().length < 6) {
            return {
                message: "New password must be at least 6 characters long",
                success: false,
                statusCode: 400,
            };
        }

        if (!resetToken || typeof resetToken !== "string") {
            return {
                message: "Valid password reset token is required",
                success: false,
                statusCode: 401,
            };
        }

        let decoded;
        try {
            decoded = verifyPasswordResetToken(resetToken);
        } catch (err) {
            return {
                message: "Invalid or expired password reset token",
                success: false,
                statusCode: 401,
            };
        }

        const existingAdmin = await admin_model.findById(decoded.id).select("+auth_key");
        if (!existingAdmin || existingAdmin.isActive === false) {
            return {
                success: false,
                statusCode: 401,
                message: "Invalid or expired password reset token",
            };
        }

        // Bind reset token strictly to the matching admin email
        if (email && String(email).toLowerCase().trim() !== existingAdmin.email.toLowerCase()) {
            return {
                success: false,
                statusCode: 403,
                message: "Reset token does not match this account",
            };
        }
        if (String(decoded.email).toLowerCase() !== existingAdmin.email.toLowerCase()) {
            return {
                success: false,
                statusCode: 403,
                message: "Reset token does not match this account",
            };
        }

        // Require stored single-use reset JTI hash (never accept a login session auth_key)
        const expectedAuthKey = `reset:${hashToken(decoded.jti)}`;
        if (
            !existingAdmin.auth_key ||
            !String(existingAdmin.auth_key).startsWith("reset:") ||
            !timingSafeCompare(expectedAuthKey, String(existingAdmin.auth_key))
        ) {
            return {
                success: false,
                statusCode: 401,
                message: "Password reset token has already been used or is invalid",
            };
        }

        const hashedPassword = await bcrypt.hash(newPassword.trim(), 10);
        const now = new Date();
        existingAdmin.password = hashedPassword;
        existingAdmin.passwordChangedAt = now;
        existingAdmin.updated_at = now;
        existingAdmin.auth_key = null;
        existingAdmin.otp = undefined;
        existingAdmin.otpExpiry = undefined;
        await existingAdmin.save();

        cache.del(`auth:user:${existingAdmin._id}`);

        try {
            const io = socketUtil.getIO();
            io.emit("ADMIN_FORCE_LOGOUT", {
                adminId: existingAdmin._id.toString(),
                reason: "Password was reset. Please log in again.",
            });
        } catch (_) {
            // Socket may not be initialized in unit test environments
        }

        return {
            success: true,
            message: "Password updated successfully",
        };
    } catch (error) {
        console.error("admin_forgatePassword error:", error.message);
        return {
            success: false,
            statusCode: 500,
            message: "Internal server error",
        };
    }
};

exports.changeAdminPassword = async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body;
        const adminId = req.user?._id || req.user?.id;

        if (!adminId || req.role !== "admin") {
            return {
                success: false,
                statusCode: 401,
                message: "Unauthorized request",
            };
        }

        if (!newPassword || typeof newPassword !== "string" || newPassword.trim().length < 6) {
            return {
                success: false,
                statusCode: 400,
                message: "New password must be at least 6 characters long",
            };
        }

        const admin = await admin_model.findById(adminId);
        if (!admin || admin.isActive === false) {
            return {
                success: false,
                statusCode: 404,
                message: "Admin account not found",
            };
        }

        if (!currentPassword) {
            return {
                success: false,
                statusCode: 400,
                message: "Current password is required",
            };
        }

        const isMatch = await bcrypt.compare(currentPassword, admin.password);
        if (!isMatch) {
            return {
                success: false,
                statusCode: 401,
                message: "Current password is incorrect",
            };
        }

        const hashedPassword = await bcrypt.hash(newPassword.trim(), 10);
        const now = new Date();
        admin.password = hashedPassword;
        admin.passwordChangedAt = now;
        admin.updated_at = now;

        const newToken = signAuthToken(
            { id: admin._id, role: "admin" },
            "30d"
        );

        admin.auth_key = `session:${hashToken(newToken)}`;
        await admin.save();

        cache.del(`auth:user:${admin._id}`);

        try {
            const io = socketUtil.getIO();
            io.emit("ADMIN_FORCE_LOGOUT", {
                adminId: admin._id.toString(),
                reason: "Password was changed by administrator. All other active sessions have been logged out.",
            });
        } catch (_) {}

        return {
            success: true,
            message: "Password updated successfully. All other devices have been logged out.",
            token: newToken,
        };
    } catch (error) {
        console.error("changeAdminPassword error:", error.message);
        return {
            success: false,
            statusCode: 500,
            message: "Failed to update password",
        };
    }
};

exports.admin_logout = async (req, res) => {
    try {
        if (!req.user) {
            return {
                success: false,
                statusCode: 401,
                message: "Unauthorized",
            };
        }
        try {
            await admin_model.findByIdAndUpdate(req.user._id, { $unset: { auth_key: "" } });
            cache.del(`auth:user:${req.user._id}`);
        } catch (dbErr) {
            console.error("Failed to remove auth_key on logout:", dbErr.message);
        }

        res.clearCookie("token");
        return {
            success: true,
            message: "Logged out successfully",
        };
    } catch (error) {
        console.error("admin_logout error:", error.message);
        return {
            success: false,
            statusCode: 500,
            message: "Internal server error",
        };
    }
};

exports.getAllSubAdmins = async (req, res) => {
    try {
        if (!isCallerSuperAdmin(req)) {
            return {
                success: false,
                statusCode: 403,
                message: "Access denied: Super Admin privileges required",
            };
        }
        const admins = await admin_model
            .find({}, "-password -otp -otpExpiry -auth_key")
            .sort({ created_at: -1 });
        return {
            success: true,
            data: admins,
        };
    } catch (error) {
        return {
            success: false,
            statusCode: 500,
            message: error.message || "Failed to fetch admin users",
        };
    }
};

exports.createSubAdmin = async (req, res) => {
    try {
        if (!isCallerSuperAdmin(req)) {
            return {
                success: false,
                statusCode: 403,
                message: "Access denied: Super Admin privileges required",
            };
        }

        const { email, password, name, permissions, role } = req.body || {};
        if (role !== undefined && role !== "subadmin") {
            return {
                success: false,
                statusCode: 403,
                message: "Cannot create superadmin accounts via this endpoint",
            };
        }

        if (!email || !password || typeof password !== "string" || password.trim().length < 6) {
            return {
                success: false,
                statusCode: 400,
                message: "Valid email and password (minimum 6 characters) are required",
            };
        }

        let validatedPermissions = [];
        if (permissions !== undefined) {
            const permCheck = validateSubAdminPermissions(permissions);
            if (!permCheck.valid) {
                return {
                    success: false,
                    statusCode: 400,
                    message: permCheck.message,
                };
            }
            validatedPermissions = permCheck.permissions;
        }

        const normalizedEmail = String(email).toLowerCase().trim();
        const existing = await admin_model.findOne({ email: normalizedEmail });
        if (existing) {
            return {
                success: false,
                statusCode: 400,
                message: "An admin account with this email already exists",
            };
        }

        const hashedPassword = await bcrypt.hash(password.trim(), 10);
        const newAdmin = new admin_model({
            email: normalizedEmail,
            password: hashedPassword,
            name: name ? String(name).trim() : "Admin User",
            role: "subadmin",
            permissions: validatedPermissions,
            isActive: true,
            passwordChangedAt: new Date(),
        });

        await newAdmin.save();

        return {
            success: true,
            message: "Sub-admin account created successfully",
            data: {
                _id: newAdmin._id,
                email: newAdmin.email,
                name: newAdmin.name,
                role: newAdmin.role,
                permissions: newAdmin.permissions,
                isActive: newAdmin.isActive,
                created_at: newAdmin.created_at,
            },
        };
    } catch (error) {
        return {
            success: false,
            statusCode: 500,
            message: error.message || "Failed to create sub-admin",
        };
    }
};

exports.updateSubAdmin = async (req, res) => {
    try {
        if (!isCallerSuperAdmin(req)) {
            return {
                success: false,
                statusCode: 403,
                message: "Access denied: Super Admin privileges required",
            };
        }

        const { id } = req.params;
        const { name, email, password, permissions, isActive, role } = req.body || {};

        if (role !== undefined) {
            return {
                success: false,
                statusCode: 403,
                message: "Administrator role modification is not allowed",
            };
        }

        const targetAdmin = await admin_model.findById(id);
        if (!targetAdmin) {
            return {
                success: false,
                statusCode: 404,
                message: "Admin account not found",
            };
        }

        const isTargetSuperAdmin =
            targetAdmin.role === "superadmin" ||
            (!targetAdmin.role && (!targetAdmin.permissions || targetAdmin.permissions.length === 0));

        if (isTargetSuperAdmin && isActive === false) {
            const activeSuperAdmins = await admin_model.countDocuments({
                role: "superadmin",
                isActive: { $ne: false },
            });
            if (activeSuperAdmins <= 1) {
                return {
                    success: false,
                    statusCode: 403,
                    message: "Cannot deactivate the final active Super Admin account",
                };
            }
        }

        if (isTargetSuperAdmin && permissions !== undefined) {
            return {
                success: false,
                statusCode: 403,
                message: "Cannot restrict or alter Super Admin permissions via sub-admin manager",
            };
        }

        if (name !== undefined) targetAdmin.name = String(name).trim();
        if (email !== undefined) {
            const normalizedEmail = String(email).toLowerCase().trim();
            const existing = await admin_model.findOne({ email: normalizedEmail, _id: { $ne: id } });
            if (existing) {
                return {
                    success: false,
                    statusCode: 400,
                    message: "Another admin account is already using this email",
                };
            }
            targetAdmin.email = normalizedEmail;
        }

        if (permissions !== undefined) {
            const permCheck = validateSubAdminPermissions(permissions);
            if (!permCheck.valid) {
                return {
                    success: false,
                    statusCode: 400,
                    message: permCheck.message,
                };
            }
            targetAdmin.permissions = permCheck.permissions;
        }

        if (isActive !== undefined) targetAdmin.isActive = !!isActive;

        let passwordChanged = false;
        if (password && typeof password === "string" && password.trim().length > 0) {
            if (password.trim().length < 6) {
                return {
                    success: false,
                    statusCode: 400,
                    message: "Password must be at least 6 characters long",
                };
            }
            targetAdmin.password = await bcrypt.hash(password.trim(), 10);
            targetAdmin.passwordChangedAt = new Date();
            passwordChanged = true;
        }

        targetAdmin.updated_at = new Date();
        await targetAdmin.save();

        // Always clear user cache on permission, status, or password changes
        cache.del(`auth:user:${targetAdmin._id}`);

        if (passwordChanged || isActive === false) {
            try {
                const io = socketUtil.getIO();
                io.emit("ADMIN_FORCE_LOGOUT", {
                    adminId: targetAdmin._id.toString(),
                    reason:
                        isActive === false
                            ? "Account has been deactivated by Super Admin."
                            : "Your password was updated by the Super Admin. Please log in again.",
                });
            } catch (_) {}
        }

        return {
            success: true,
            message: "Admin account updated successfully",
            data: {
                _id: targetAdmin._id,
                email: targetAdmin.email,
                name: targetAdmin.name,
                role: targetAdmin.role,
                permissions: targetAdmin.permissions,
                isActive: targetAdmin.isActive,
                updated_at: targetAdmin.updated_at,
            },
        };
    } catch (error) {
        return {
            success: false,
            statusCode: 500,
            message: error.message || "Failed to update sub-admin",
        };
    }
};

exports.deleteSubAdmin = async (req, res) => {
    try {
        if (!isCallerSuperAdmin(req)) {
            return {
                success: false,
                statusCode: 403,
                message: "Access denied: Super Admin privileges required",
            };
        }

        const { id } = req.params;
        const targetAdmin = await admin_model.findById(id);
        if (!targetAdmin) {
            return {
                success: false,
                statusCode: 404,
                message: "Admin account not found",
            };
        }

        const isTargetSuperAdmin =
            targetAdmin.role === "superadmin" ||
            (!targetAdmin.role && (!targetAdmin.permissions || targetAdmin.permissions.length === 0));

        if (isTargetSuperAdmin) {
            return {
                success: false,
                statusCode: 403,
                message: "Cannot delete a Super Admin account",
            };
        }

        if (String(targetAdmin._id) === String(req.user?._id)) {
            return {
                success: false,
                statusCode: 403,
                message: "Cannot delete your own active account",
            };
        }

        cache.del(`auth:user:${id}`);

        try {
            const io = socketUtil.getIO();
            io.emit("ADMIN_FORCE_LOGOUT", {
                adminId: id.toString(),
                reason: "Account has been deleted by Super Admin.",
            });
        } catch (_) {}

        await admin_model.findByIdAndDelete(id);

        return {
            success: true,
            message: "Admin account removed successfully",
        };
    } catch (error) {
        return {
            success: false,
            statusCode: 500,
            message: error.message || "Failed to remove admin account",
        };
    }
};

exports.ALLOWED_SUBADMIN_PERMISSIONS = ALLOWED_SUBADMIN_PERMISSIONS;
