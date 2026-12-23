const {
    admin_login, admin_logout, sendOtpTOadmin, verifyOtp, admin_forgatePassword,
    getAllSubAdmins, createSubAdmin, updateSubAdmin, deleteSubAdmin, changeAdminPassword
} = require("../services/adminValidation");

exports.admin_login = async (req, res) => {
    try {
        const data = await admin_login(req, res);
        if (data.success) {
            return res.status(200).json(data);
        }
        return res.status(data.statusCode || 401).json(data);
    } catch (error) {
        console.error("admin_login controller error:", error.message);
        return res.status(500).json({ success: false, message: "Internal server error" });
    }
};

exports.admin_logout = async (req, res) => {
    try {
        const data = await admin_logout(req, res);
        if (data.success) {
            return res.status(200).json(data);
        }
        return res.status(data.statusCode || 403).json(data);
    } catch (error) {
        console.error("admin_logout controller error:", error.message);
        return res.status(500).json({ success: false, message: "Internal server error" });
    }
};

exports.sendOtpTOadmin = async (req, res) => {
    try {
        const data = await sendOtpTOadmin(req, res);
        if (data.success) {
            return res.status(200).json(data);
        }
        return res.status(data.statusCode || 400).json(data);
    } catch (error) {
        console.error("sendOtpTOadmin controller error:", error.message);
        return res.status(500).json({ success: false, message: "Internal server error" });
    }
};

exports.verifyOtp = async (req, res) => {
    try {
        const data = await verifyOtp(req, res);
        if (data.success) {
            return res.status(200).json(data);
        }
        return res.status(data.statusCode || 401).json(data);
    } catch (error) {
        console.error("verifyOtp controller error:", error.message);
        return res.status(500).json({ success: false, message: "Internal server error" });
    }
};

exports.admin_forgatePassword = async (req, res) => {
    try {
        const data = await admin_forgatePassword(req, res);
        if (data.success) {
            return res.status(200).json(data);
        }
        return res.status(data.statusCode || 401).json(data);
    } catch (error) {
        console.error("admin_forgatePassword controller error:", error.message);
        return res.status(500).json({ success: false, message: "Internal server error" });
    }
};

exports.changeAdminPassword = async (req, res) => {
    try {
        const data = await changeAdminPassword(req, res);
        return res.status(data.success ? 200 : (data.statusCode || 400)).json(data);
    } catch (error) {
        console.error("changeAdminPassword controller error:", error.message);
        return res.status(500).json({ success: false, message: "Internal server error" });
    }
};

exports.getAllSubAdmins = async (req, res) => {
    try {
        const data = await getAllSubAdmins(req, res);
        return res.status(data.success ? 200 : (data.statusCode || 403)).json(data);
    } catch (error) {
        console.error("getAllSubAdmins controller error:", error.message);
        return res.status(500).json({ success: false, message: "Internal server error" });
    }
};

exports.createSubAdmin = async (req, res) => {
    try {
        const data = await createSubAdmin(req, res);
        return res.status(data.success ? 201 : (data.statusCode || 400)).json(data);
    } catch (error) {
        console.error("createSubAdmin controller error:", error.message);
        return res.status(500).json({ success: false, message: "Internal server error" });
    }
};

exports.updateSubAdmin = async (req, res) => {
    try {
        const data = await updateSubAdmin(req, res);
        return res.status(data.success ? 200 : (data.statusCode || 400)).json(data);
    } catch (error) {
        console.error("updateSubAdmin controller error:", error.message);
        return res.status(500).json({ success: false, message: "Internal server error" });
    }
};

exports.deleteSubAdmin = async (req, res) => {
    try {
        const data = await deleteSubAdmin(req, res);
        return res.status(data.success ? 200 : (data.statusCode || 400)).json(data);
    } catch (error) {
        console.error("deleteSubAdmin controller error:", error.message);
        return res.status(500).json({ success: false, message: "Internal server error" });
    }
};
