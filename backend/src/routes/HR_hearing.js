const express = require("express");

const {
    addHearing,
    updateHearing,
    deleteHearing,
    getHearing,
    applyForHearing,
    updateApplicationStatus,
    deleteApplication
} = require('../controllers/HR_hearing')

const router = express.Router()
const { protect, requirePermission } = require('../middleware/authMiddleware');

const requireHiringAccess = requirePermission('hiring', { allowStaffRoles: ['hr'] });

router.post('/addHearing', protect, requireHiringAccess, addHearing)
router.put('/updateHearing/:id', protect, requireHiringAccess, updateHearing)
router.delete('/deleteHearing/:id', protect, requireHiringAccess, deleteHearing)
router.get('/getHearing', getHearing)

// Public route for job applicants
router.post('/hearing/:id/apply', applyForHearing)

// Admin / HR routes for application management
router.patch('/hearing/:id/applications/:appId/status', protect, requireHiringAccess, updateApplicationStatus)
router.delete('/hearing/:id/applications/:appId', protect, requireHiringAccess, deleteApplication)

module.exports = router;