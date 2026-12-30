const express = require('express');
const router = express.Router();
const {
  createStaff,
  getAllStaff,
  getRemovedStaff,
  getAllCounselors,
  getStaffById,
  updateStaff,
  deleteStaff,
  rejoinStaff,
  clockOutStaff,
  clockInStaff,
  clearSalary,
  revertSalary,
  updateSatisfactionLevel,
  updateTodayComment,
  updateAttendance,
  loginStaff,
  updateTodayWork,
  toggleTaskComplete,
  submitWorkReport,
  getWorkReports,
  submitAllReports,
  markLeave,
  getStaffLeaves,
  uploadDocument,
  deleteDocument,
  addExtraTask,
  getMyReportees,
  updateProfilePic,
  createAdmission,
  getAllAdmissions,
  updateAdmission,
  deleteAdmission,
  verifySalaryPassword,
  getSalarySheet,
  createSale,
  getAllSales,
  updateSale,
  deleteSale,
  approveAllTasks,
  approveStaffTasks,
  clockOutAllStaff,
  updateStaffAccess,
  addAdvance,
  deleteAdvance,
  updateAdvance,
  getSalaryLockStatus,
  toggleSalaryLock,
  getBiometricRegisterChallenge,
  verifyBiometricRegistration,
  getBiometricLoginChallenge,
  verifyBiometricLogin,
  getStaffBiometricCredentials,
  deleteBiometricCredential
} = require('../controllers/staffController');
const { protect, requirePermission, requireSalaryVerification } = require('../middleware/authMiddleware');
const { requireOfficeWifi } = require('../middleware/officeWifi');
const { createRateLimiter } = require('../middleware/rateLimiter');
const upload = require('../middleware/upload');

const salaryVerifyLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: 'Too many salary verification attempts. Please try again later.',
  keyGenerator: (req) => `${req.user?._id || req.ip || 'anon'}:salary-verify`
});

router.post('/login', loginStaff);

// Biometric login routes (public)
router.post('/biometric/login-challenge', getBiometricLoginChallenge);
router.post('/biometric/login-verify', verifyBiometricLogin);

// Protected routes below
router.use(protect);

// Salary sheet routes (authenticated + rate-limited + permission-checked + secondary verification)
router.post(
  '/salary-sheet/verify',
  salaryVerifyLimiter,
  requirePermission(['salarySheet', 'clients', 'wallet', 'staffDetail', 'removedEmployees']),
  verifySalaryPassword
);
router.get('/salary-sheet', requirePermission('salarySheet'), requireSalaryVerification, getSalarySheet);

// Biometric registration & management routes (authenticated)
router.get('/biometric/credentials', getStaffBiometricCredentials);
router.post('/biometric/register-challenge', getBiometricRegisterChallenge);
router.post('/biometric/register-verify', verifyBiometricRegistration);
router.delete('/biometric/credentials/:credentialId', deleteBiometricCredential);

router.post('/', requirePermission('addStaff'), createStaff);
router.get(
  '/',
  requirePermission(['dashboard', 'staffDetail', 'todayWork', 'salarySheet', 'companyLeads'])
  ,
  getAllStaff
);
router.get('/removed', requirePermission('removedEmployees'), getRemovedStaff);
router.get('/counselors', getAllCounselors);
router.get('/my-reportees', getMyReportees);

// Admission routes
router.post('/admissions', requirePermission('staffDetail', { allowStaffRoles: ['counselor'] }), createAdmission);
router.get('/admissions', requirePermission('staffDetail', { allowStaffRoles: ['counselor'] }), getAllAdmissions);
router.put('/admissions/:id', requirePermission('staffDetail', { allowStaffRoles: ['counselor'] }), updateAdmission);
router.delete('/admissions/:id', requirePermission('staffDetail', { allowStaffRoles: ['counselor'] }), deleteAdmission);

// Sales routes
router.post('/sales', requirePermission('staffDetail', { allowStaffRoles: ['sales team', 'sales'] }), createSale);
router.get('/sales', requirePermission('staffDetail', { allowStaffRoles: ['sales team', 'sales'] }), getAllSales);
router.put('/sales/:id', requirePermission('staffDetail', { allowStaffRoles: ['sales team', 'sales'] }), updateSale);
router.delete('/sales/:id', requirePermission('staffDetail', { allowStaffRoles: ['sales team', 'sales'] }), deleteSale);

// Static/literal routes first
router.get('/reports', requirePermission('todayWork'), getWorkReports);
router.get('/leaves/all', requirePermission(['dashboard', 'staffDetail', 'salarySheet']), getStaffLeaves);
router.post('/submit-all-reports', requirePermission('todayWork'), submitAllReports);
router.post('/approve-all-tasks', requirePermission('todayWork'), approveAllTasks);
router.post('/mark-leave', requirePermission(['dashboard', 'staffDetail']), markLeave);
router.patch('/clock-out-all', requirePermission(['dashboard', 'staffDetail']), requireOfficeWifi, clockOutAllStaff);
router.post('/clock-out-all', requirePermission(['dashboard', 'staffDetail']), requireOfficeWifi, clockOutAllStaff);

// Salary lock routes
router.get('/salary-lock-status', getSalaryLockStatus);
router.patch('/toggle-salary-lock', requirePermission(['salarySheet', 'dashboard']), toggleSalaryLock);
router.post('/toggle-salary-lock', requirePermission(['salarySheet', 'dashboard']), toggleSalaryLock);

// Dynamic parameter routes
router.get('/:id', getStaffById);
router.put('/:id', requirePermission(['staffDetail', 'removedEmployees']), updateStaff);
router.patch('/:id/access', requirePermission('staffDetail'), updateStaffAccess);
router.delete('/:id', requirePermission('staffDetail'), deleteStaff);
router.patch('/:id/rejoin', requirePermission('removedEmployees'), rejoinStaff);
router.patch('/:id/clock-out', requireOfficeWifi, clockOutStaff);
router.patch('/:id/clock-in', requireOfficeWifi, clockInStaff);
router.patch('/:id/today-work', updateTodayWork);
router.patch('/:id/toggle-task', toggleTaskComplete);
router.patch('/:id/approve-all-tasks', requirePermission('todayWork'), approveStaffTasks);
router.post('/:id/add-extra-task', addExtraTask);
router.post('/:id/submit-report', submitWorkReport);
router.patch('/:id/clear-salary', requirePermission(['salarySheet', 'staffDetail', 'removedEmployees']), clearSalary);
router.patch('/:id/revert-salary', requirePermission(['salarySheet', 'staffDetail', 'removedEmployees']), revertSalary);
router.post('/:id/advance', requirePermission(['salarySheet', 'staffDetail']), addAdvance);
router.delete('/:id/advance/:advanceId', requirePermission(['salarySheet', 'staffDetail']), deleteAdvance);
router.patch('/:id/advance/:advanceId', requirePermission(['salarySheet', 'staffDetail']), updateAdvance);
router.patch('/:id/satisfaction-level', updateSatisfactionLevel);
router.patch('/:id/today-comment', updateTodayComment);
router.post('/:id/attendance', requirePermission(['staffDetail', 'salarySheet']), updateAttendance);

// Document routes
router.post('/:id/upload-document', upload.single('document'), uploadDocument);
router.delete('/:id/document/:docId', deleteDocument);
router.post('/:id/profile-pic', upload.single('profilePic'), updateProfilePic);

module.exports = router;
