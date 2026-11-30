const Staff = require('../models/Staff');
const Client = require('../models/Client');
const StudentAdmission = require('../models/StudentAdmission');
const Sale = require('../models/Sale');
const AssignedWorkReport = require('../models/AssignedWorkReport');
const Transaction = require('../models/Transaction');
const Admin = require('../models/adminModel');
const GlobalSetting = require('../models/GlobalSetting');
const cache = require('../utils/cache');
const fs = require('fs');
const cloudinary = require('../config/cloudinary');
const jwt = require('jsonwebtoken');
const upload = require('../middleware/upload');
const socketUtil = require('../../socket');
const {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse
} = require('@simplewebauthn/server');

// Helper function to check if staff salary & payout visibility is locked by admin
const isStaffSalaryLocked = async () => {
  try {
    const setting = await GlobalSetting.findOne({ key: 'isSalaryLocked' });
    return setting ? Boolean(setting.value) : false;
  } catch (err) {
    console.error('Error reading isSalaryLocked setting:', err);
    return false;
  }
};

// Helper function to check if two dates are the same day in IST
const isSameDayIST = (d1, d2 = new Date()) => {
  if (!d1 || !d2) return false;
  const date1 = new Date(d1);
  const date2 = new Date(d2);
  if (isNaN(date1.getTime()) || isNaN(date2.getTime())) return false;
  const s1 = date1.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const s2 = date2.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  return s1 === s2;
};

// Helper function to get exact IST day boundaries in UTC (accepts Date or 'YYYY-MM-DD' string)
const getTodayRangeIST = (dateInput = new Date()) => {
  let year, month, day, istString;
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
    istString = dateInput;
    [year, month, day] = dateInput.split('-').map(Number);
  } else {
    const baseDate = dateInput instanceof Date ? dateInput : new Date(dateInput);
    istString = baseDate.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    [year, month, day] = istString.split('-').map(Number);
  }
  const start = new Date(Date.UTC(year, month - 1, day, 0, 0, 0) - (5.5 * 60 * 60 * 1000));
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end, istString };
};

// Helper function to normalize task names (handles hyphens, underscores, extra spaces, and casing)
const normalizeTaskName = (name) => {
  if (!name || typeof name !== 'string') return '';
  return name.toLowerCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim();
};

// Helper to extract RP ID & origins dynamically
const getExpectedOriginsAndRpID = (req) => {
  const originHeader = req.get('origin') || req.get('referer');
  const origins = [
    'https://employee.rizeworld.in',
    'http://employee.rizeworld.in',
    'https://admin.rizeworld.in',
    'http://admin.rizeworld.in',
    'https://staff.rizeworld.in',
    'http://staff.rizeworld.in',
    'https://rizeworld.in',
    'http://rizeworld.in',
    'https://www.rizeworld.in',
    'http://www.rizeworld.in',
    'https://rizeworldinstitute.in',
    'https://www.rizeworldinstitute.in',
    'https://backend.rizeworld.in',
    'http://localhost:5175',
    'http://localhost:5173',
    'http://localhost:3000',
    'http://localhost:45000',
    'http://127.0.0.1:5175',
    'http://127.0.0.1:5173'
  ];

  let rpID = 'localhost';
  if (originHeader) {
    try {
      const parsed = new URL(originHeader);
      rpID = parsed.hostname;
      if (!origins.includes(parsed.origin)) {
        origins.push(parsed.origin);
      }
    } catch (e) {}
  } else {
    rpID = (req.get('x-forwarded-host') || req.get('host') || 'localhost').split(':')[0];
  }

  const rpIDs = Array.from(new Set([
    rpID,
    'employee.rizeworld.in',
    'admin.rizeworld.in',
    'staff.rizeworld.in',
    'rizeworld.in',
    'localhost',
    '127.0.0.1',
    'rizeworldinstitute.in',
    'backend.rizeworld.in'
  ]));

  return { expectedOrigin: origins, expectedRPID: rpIDs, rpID };
};

// Formats full staff login payload with token
const formatStaffLoginPayload = async (staff) => {
  const token = jwt.sign(
    { id: staff._id, employeeId: staff.employeeId, role: 'staff' },
    process.env.SECRET_KEY || 'default_secret',
    { expiresIn: '30d' }
  );

  staff.authToken = token;
  await staff.save();

  const todayClockRecord = staff.clock?.find(c =>
    c.date && isSameDayIST(c.date, new Date())
  );

  let reportingPersonName = '-';
  if (staff.reportingPerson && staff.reportingPerson.length > 0) {
    const managers = await Staff.find({ employeeId: { $in: staff.reportingPerson } });
    if (managers && managers.length > 0) {
      reportingPersonName = managers.map(m => m.name).join(', ');
    }
  }

  return {
    success: true,
    message: 'Login successful',
    data: {
      id: staff._id,
      name: staff.name,
      employeeId: staff.employeeId,
      department: staff.department,
      email: staff.email,
      profilePic: staff.profilePic || '',
      joiningDate: staff.joiningDate,
      monthlySalary: staff.monthlySalary,
      clock: staff.clock,
      work: staff.work,
      status: staff.status,
      clock_status: staff.clock_status,
      attendance: staff.attendance,
      salaryHistory: staff.salaryHistory,
      salaryRevisions: staff.salaryRevisions || [],
      advances: staff.advances || [],
      jobType: staff.jobType || '',
      createdAt: staff.createdAt,
      leaves: staff.leaves,
      totalCasualLeaves: staff.totalCasualLeaves,
      todayClock: todayClockRecord || null,
      role: staff.role,
      reportingPerson: staff.reportingPerson || [],
      reportingPersonName,
      todaySatisfaction: staff.todaySatisfaction || 'none',
      satisfactionHistory: staff.satisfactionHistory || [],
      todayComment: staff.todayComment || '',
      commentHistory: staff.commentHistory || [],
      commentUpdatedBy: staff.commentUpdatedBy || '',
      permissions: staff.permissions,
      isSalaryLocked: (await isStaffSalaryLocked()) || Boolean(staff.isSalaryLocked),
      hasBiometrics: Boolean(staff.biometricCredentials && staff.biometricCredentials.length > 0)
    },
    token
  };
};

// Staff Login
exports.loginStaff = async (req, res) => {
  try {
    const { employeeId, password } = req.body;

    const staff = await Staff.findOne({ employeeId, isRemoved: { $ne: true } });
    if (!staff) {
      return res.status(401).json({ success: false, message: 'Invalid Employee ID' });
    }

    const isMatch = await staff.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Invalid Password' });
    }

    const responsePayload = await formatStaffLoginPayload(staff);
    res.status(200).json(responsePayload);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Resolve staff ID from req.user, req.staff, body, or custom header
const resolveStaffId = (req) => {
  return (
    req.user?._id ||
    req.user?.id ||
    req.staff?._id ||
    req.staff?.id ||
    req.body?.staffId ||
    req.headers['x-staff-id'] ||
    null
  );
};

// Biometric Registration: Step 1 - Generate challenge for logged in staff
exports.getBiometricRegisterChallenge = async (req, res) => {
  try {
    const staffId = resolveStaffId(req);
    if (!staffId) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }

    const staff = await Staff.findById(staffId);
    if (!staff || staff.isRemoved) {
      return res.status(404).json({ success: false, message: 'Staff member not found' });
    }

    const { rpID } = getExpectedOriginsAndRpID(req);

    const excludeCredentials = (staff.biometricCredentials || []).map(cred => ({
      id: cred.credentialID,
      transports: cred.transports || []
    }));

    const options = await generateRegistrationOptions({
      rpName: 'RizeWorld Staff Portal',
      rpID,
      userID: new Uint8Array(Buffer.from(staff._id.toString())),
      userName: staff.employeeId || staff.email,
      userDisplayName: staff.name || staff.employeeId,
      attestationType: 'none',
      excludeCredentials,
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred'
      },
      timeout: 60000
    });

    staff.currentBiometricChallenge = options.challenge;
    await staff.save();

    cache.set('bio_reg_' + options.challenge, { challenge: options.challenge, staffId: staff._id.toString() }, 300);

    res.status(200).json({
      success: true,
      options
    });
  } catch (error) {
    console.error('getBiometricRegisterChallenge error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// Biometric Registration: Step 2 - Verify registration response and store public key
exports.verifyBiometricRegistration = async (req, res) => {
  try {
    const staffId = resolveStaffId(req);
    if (!staffId) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }

    const { response, deviceName } = req.body;
    if (!response) {
      return res.status(400).json({ success: false, message: 'Biometric response data is required' });
    }

    const staff = await Staff.findById(staffId);
    if (!staff || staff.isRemoved) {
      return res.status(404).json({ success: false, message: 'Staff member not found' });
    }

    const expectedChallenge = staff.currentBiometricChallenge;
    if (!expectedChallenge) {
      return res.status(400).json({ success: false, message: 'Biometric registration expired or challenge missing. Please try again.' });
    }

    const { expectedOrigin, expectedRPID } = getExpectedOriginsAndRpID(req);

    const verification = await verifyRegistrationResponse({
      response,
      expectedChallenge,
      expectedOrigin,
      expectedRPID,
      requireUserVerification: false
    });

    if (!verification.verified || !verification.registrationInfo) {
      return res.status(400).json({ success: false, message: 'Biometric registration verification failed.' });
    }

    const { credentialID, credentialPublicKey, counter } = verification.registrationInfo;

    // Filter out duplicate if re-registering
    staff.biometricCredentials = (staff.biometricCredentials || []).filter(
      c => c.credentialID !== credentialID
    );

    staff.biometricCredentials.push({
      credentialID,
      publicKey: Buffer.from(credentialPublicKey).toString('base64url'),
      counter,
      transports: response.response?.transports || [],
      deviceName: deviceName || 'Device ' + (staff.biometricCredentials.length + 1),
      createdAt: new Date()
    });

    staff.currentBiometricChallenge = null;
    await staff.save();

    res.status(200).json({
      success: true,
      message: 'Biometric credential registered successfully',
      credentials: staff.biometricCredentials.map(c => ({
        credentialID: c.credentialID,
        deviceName: c.deviceName,
        createdAt: c.createdAt
      }))
    });
  } catch (error) {
    console.error('verifyBiometricRegistration error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// Biometric Login: Step 1 - Generate authentication challenge (Public endpoint)
exports.getBiometricLoginChallenge = async (req, res) => {
  try {
    const { employeeId } = req.body || {};
    const { rpID } = getExpectedOriginsAndRpID(req);

    let allowCredentials = undefined;
    let targetStaff = null;

    if (employeeId && typeof employeeId === 'string' && employeeId.trim()) {
      targetStaff = await Staff.findOne({ employeeId: employeeId.trim(), isRemoved: { $ne: true } });
      if (targetStaff && targetStaff.biometricCredentials?.length > 0) {
        allowCredentials = targetStaff.biometricCredentials.map(c => ({
          id: c.credentialID,
          transports: c.transports || []
        }));
      }
    }

    const options = await generateAuthenticationOptions({
      rpID,
      allowCredentials,
      userVerification: 'preferred',
      timeout: 60000
    });

    // Store in cache for 5 minutes
    cache.set('bio_auth_' + options.challenge, {
      challenge: options.challenge,
      employeeId: targetStaff?.employeeId || null,
      staffId: targetStaff?._id?.toString() || null
    }, 300);

    if (targetStaff) {
      targetStaff.currentBiometricChallenge = options.challenge;
      await targetStaff.save();
    }

    res.status(200).json({
      success: true,
      options
    });
  } catch (error) {
    console.error('getBiometricLoginChallenge error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// Biometric Login: Step 2 - Verify biometric response and issue JWT (Public endpoint)
exports.verifyBiometricLogin = async (req, res) => {
  try {
    const { response, employeeId } = req.body;
    if (!response || !response.id) {
      return res.status(400).json({ success: false, message: 'Invalid biometric authentication response' });
    }

    // 1. Locate the staff member
    let staff = null;
    if (employeeId && typeof employeeId === 'string' && employeeId.trim()) {
      staff = await Staff.findOne({ employeeId: employeeId.trim(), isRemoved: { $ne: true } });
    }

    if (!staff) {
      // Find by credential ID across all staff
      staff = await Staff.findOne({
        'biometricCredentials.credentialID': response.id,
        isRemoved: { $ne: true }
      });
    }

    if (!staff) {
      return res.status(404).json({
        success: false,
        message: 'No staff account found associated with this biometric device. Please log in with Employee ID & Password first to register your Fingerprint / Face ID.'
      });
    }

    // 2. Locate credential record
    const cred = staff.biometricCredentials?.find(c => c.credentialID === response.id);
    if (!cred) {
      return res.status(400).json({
        success: false,
        message: 'Biometric credential not recognized for this account.'
      });
    }

    // 3. Resolve challenge
    let expectedChallenge = staff.currentBiometricChallenge;
    if (!expectedChallenge) {
      // Check cache if user didn't have currentBiometricChallenge directly
      try {
        const clientDataStr = Buffer.from(response.response.clientDataJSON, 'base64url').toString('utf8');
        const clientData = JSON.parse(clientDataStr);
        if (clientData.challenge) {
          const cached = cache.get('bio_auth_' + clientData.challenge);
          if (cached) {
            expectedChallenge = cached.challenge;
          }
        }
      } catch (e) {}
    }

    if (!expectedChallenge) {
      return res.status(400).json({
        success: false,
        message: 'Biometric authentication session timed out. Please tap again to retry.'
      });
    }

    const { expectedOrigin, expectedRPID } = getExpectedOriginsAndRpID(req);

    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin,
      expectedRPID,
      authenticator: {
        credentialID: cred.credentialID,
        credentialPublicKey: new Uint8Array(Buffer.from(cred.publicKey, 'base64url')),
        counter: cred.counter || 0,
        transports: cred.transports || []
      },
      requireUserVerification: false
    });

    if (!verification.verified) {
      return res.status(401).json({
        success: false,
        message: 'Biometric verification failed. Please try again or use your password.'
      });
    }

    // Update counter and clear challenge
    cred.counter = verification.authenticationInfo.newCounter;
    staff.currentBiometricChallenge = null;
    await staff.save();

    // Log the user in with the standard token and payload
    const loginPayload = await formatStaffLoginPayload(staff);
    return res.status(200).json(loginPayload);
  } catch (error) {
    console.error('verifyBiometricLogin error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get registered biometric devices for current staff
exports.getStaffBiometricCredentials = async (req, res) => {
  try {
    const staffId = resolveStaffId(req);
    if (!staffId) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }

    const staff = await Staff.findById(staffId).select('biometricCredentials');
    if (!staff) {
      return res.status(404).json({ success: false, message: 'Staff member not found' });
    }

    const credentials = (staff.biometricCredentials || []).map(c => ({
      credentialID: c.credentialID,
      deviceName: c.deviceName || 'Registered Device',
      createdAt: c.createdAt
    }));

    res.status(200).json({
      success: true,
      credentials
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Delete a registered biometric device
exports.deleteBiometricCredential = async (req, res) => {
  try {
    const staffId = resolveStaffId(req);
    const { credentialId } = req.params;

    if (!staffId) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }

    const staff = await Staff.findById(staffId);
    if (!staff) {
      return res.status(404).json({ success: false, message: 'Staff member not found' });
    }

    staff.biometricCredentials = (staff.biometricCredentials || []).filter(
      c => c.credentialID !== credentialId
    );
    await staff.save();

    res.status(200).json({
      success: true,
      message: 'Device biometric removed successfully',
      credentials: staff.biometricCredentials.map(c => ({
        credentialID: c.credentialID,
        deviceName: c.deviceName,
        createdAt: c.createdAt
      }))
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Create staff
exports.createStaff = async (req, res) => {
  try {
    // Validate required fields for creation
    if (!req.body.name || !req.body.phone || !req.body.email ||
      !req.body.monthlySalary || !req.body.department ||
      !req.body.jobType || !req.body.password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide all required fields: name, phone, email, monthlySalary, department, jobType, password'
      });
    }

    // Auto-generate employee ID if not provided
    if (!req.body.employeeId) {
      const count = await Staff.countDocuments();
      req.body.employeeId = `RW-${1000 + count + 1}`;
    }

    // Process documents: if they are strings, convert to objects
    if (req.body.documents && Array.isArray(req.body.documents)) {
      req.body.documents = req.body.documents.map(doc => {
        if (typeof doc === 'string') {
          return { name: doc, path: '' };
        }
        return doc;
      });
    }

    const staff = new Staff(req.body);
    if (!staff.salaryRevisions || staff.salaryRevisions.length === 0) {
      staff.salaryRevisions = [{
        effectiveDate: staff.joiningDate || new Date(),
        monthlySalary: staff.monthlySalary || 0,
        jobType: staff.jobType || ''
      }];
    }
    await staff.save();
    res.status(201).json({
      success: true,
      data: staff
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// Get all staff
exports.getAllStaff = async (req, res) => {
  try {
    const cacheKey = 'staff:all';

    const staffWithCounts = await cache.fetchOrCompute(cacheKey, async () => {
      // Exclude heavy multi-year embedded arrays and documents to prune response size
      // Slice work to only recent 5 entries to avoid transferring years of daily tasks
      const staff = await Staff.find({ isRemoved: { $ne: true } })
        .select('-attendance -satisfactionHistory -commentHistory -documents')
        .slice('work', -5)
        .sort({ createdAt: -1 })
        .lean();
      
      // Group counts in 2 bulk aggregation queries instead of N+1 loop queries
      const [admissionAgg, salesAgg] = await Promise.all([
        StudentAdmission.aggregate([
          { $group: { _id: '$counselorId', count: { $sum: 1 } } }
        ]),
        Sale.aggregate([
          { $group: { _id: '$salesPersonId', count: { $sum: 1 } } }
        ])
      ]);

      const admissionMap = new Map(admissionAgg.map(a => [String(a._id), a.count]));
      const salesMap = new Map(salesAgg.map(s => [String(s._id), s.count]));

      const now = new Date();

      return staff.map((staffObj) => {
        const staffIdStr = String(staffObj._id);
        if (staffObj.role === 'Counselor') {
          staffObj.admissionsCount = admissionMap.get(staffIdStr) || 0;
        }
        if (staffObj.role === 'Sales Team' || staffObj.role === 'Sales') {
          staffObj.salesCount = salesMap.get(staffIdStr) || 0;
        }
        // Keep only today's work object in summary list to avoid multi-year work array bloat
        if (staffObj.work && staffObj.work.length > 0) {
          const todayWorks = staffObj.work.filter(w => w && w.date && isSameDayIST(w.date, now));
          if (todayWorks.length > 1) {
            // Consolidate duplicate entries into one coherent entry
            const consolidatedTasks = [];
            const seen = new Set();
            todayWorks.forEach(w => {
              (w.tasks || []).forEach(t => {
                const key = (t.name || '').trim().toLowerCase();
                if (!seen.has(key)) {
                  seen.add(key);
                  consolidatedTasks.push(t);
                } else if (t.completed) {
                  const existing = consolidatedTasks.find(ct => (ct.name || '').trim().toLowerCase() === key);
                  if (existing) existing.completed = true;
                }
              });
            });
            staffObj.work = [{
              ...todayWorks[0],
              tasks: consolidatedTasks,
              date: todayWorks[0].date
            }];
          } else {
            staffObj.work = todayWorks;
          }
        } else {
          staffObj.work = [];
        }
        // Keep only today's clock entry so clock in / clock out times display accurately
        if (staffObj.clock && staffObj.clock.length > 0) {
          staffObj.clock = staffObj.clock.filter(c => c && c.date && isSameDayIST(c.date, now));
        } else {
          staffObj.clock = [];
        }
        // Ensure documents array is defined for frontend safety
        staffObj.documents = staffObj.documents || [];
        return staffObj;
      });
    }, 60);

    res.status(200).json({
      success: true,
      count: staffWithCounts.length,
      data: staffWithCounts
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// Verify salary sheet password
exports.verifySalaryPassword = async (req, res) => {
  try {
    const { password } = req.body;
    const correctPassword = process.env.SALARY_SHEET_PASSWORD;

    if (!correctPassword) {
      return res.status(500).json({ success: false, message: 'Salary sheet password not configured on server.' });
    }

    if (password !== correctPassword) {
      return res.status(401).json({ success: false, message: 'Incorrect password. Access denied.' });
    }

    res.status(200).json({ success: true, message: 'Access granted.' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get salary sheet (all active staff base salaries + payout data)
exports.getSalarySheet = async (req, res) => {
  try {
    const cacheKey = 'staff:salary-sheet';

    const result = await cache.fetchOrCompute(cacheKey, async () => {
      const staff = await Staff.find({ isRemoved: { $ne: true } })
        .select('name employeeId department role jobType monthlySalary joiningDate clock attendance leaves createdAt salaryRevisions salaryHistory advances salaryCalculationType exemptClockInOut salaryStatus')
        .sort({ department: 1, name: 1 })
        .lean();

      const totalPayroll = staff.reduce((sum, s) => sum + (s.monthlySalary || 0), 0);

      return {
        count: staff.length,
        totalPayroll,
        data: staff
      };
    }, 60);

    res.status(200).json({
      success: true,
      ...result
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get removed staff
exports.getRemovedStaff = async (req, res) => {
  try {
    const cacheKey = 'staff:removed';
    const staff = await cache.fetchOrCompute(cacheKey, async () => {
      return Staff.find({ isRemoved: true })
        .select('-satisfactionHistory -commentHistory -documents')
        .sort({ removedAt: -1, createdAt: -1 })
        .lean();
    }, 60);

    res.status(200).json({
      success: true,
      count: staff.length,
      data: staff
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// Get all counselors
exports.getAllCounselors = async (req, res) => {
  try {
    const counselors = await Staff.find({ role: 'Counselor', isRemoved: { $ne: true } })
      .select('name employeeId email')
      .sort({ createdAt: -1 })
      .lean();

    res.status(200).json({
      success: true,
      count: counselors.length,
      data: counselors
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// Create student admission
exports.createAdmission = async (req, res) => {
  try {
    const admission = new StudentAdmission(req.body);
    await admission.save();
    res.status(201).json({
      success: true,
      data: admission
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// Get all admissions
exports.getAllAdmissions = async (req, res) => {
  try {
    const { counselorId } = req.query;
    let filter = {};
    if (counselorId) filter.counselorId = counselorId;

    const admissions = await StudentAdmission.find(filter).sort({ createdAt: -1 }).lean();
    res.status(200).json({
      success: true,
      count: admissions.length,
      data: admissions
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// Update admission
exports.updateAdmission = async (req, res) => {
  try {
    const admission = await StudentAdmission.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    );
    if (!admission) {
      return res.status(404).json({
        success: false,
        message: 'Admission not found'
      });
    }
    res.status(200).json({
      success: true,
      data: admission
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// Delete admission
exports.deleteAdmission = async (req, res) => {
  try {
    const admission = await StudentAdmission.findByIdAndDelete(req.params.id);
    if (!admission) {
      return res.status(404).json({
        success: false,
        message: 'Admission not found'
      });
    }
    res.status(200).json({
      success: true,
      message: 'Admission deleted successfully'
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// Create sale
exports.createSale = async (req, res) => {
  try {
    const sale = new Sale(req.body);
    await sale.save();
    res.status(201).json({
      success: true,
      data: sale
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// Get all sales
exports.getAllSales = async (req, res) => {
  try {
    const { salesPersonId } = req.query;
    let filter = {};
    if (salesPersonId) filter.salesPersonId = salesPersonId;

    const sales = await Sale.find(filter).sort({ saleDate: -1 }).lean();
    res.status(200).json({
      success: true,
      count: sales.length,
      data: sales
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// Update sale
exports.updateSale = async (req, res) => {
  try {
    const sale = await Sale.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    );
    if (!sale) {
      return res.status(404).json({
        success: false,
        message: 'Sale not found'
      });
    }
    res.status(200).json({
      success: true,
      data: sale
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// Delete sale
exports.deleteSale = async (req, res) => {
  try {
    const sale = await Sale.findByIdAndDelete(req.params.id);
    if (!sale) {
      return res.status(404).json({
        success: false,
        message: 'Sale not found'
      });
    }
    res.status(200).json({
      success: true,
      message: 'Sale deleted successfully'
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};


// Get single staff by ID
exports.getStaffById = async (req, res) => {
  try {
    const staff = await Staff.findOne({ _id: req.params.id, isRemoved: { $ne: true } });
    if (!staff) {
      return res.status(404).json({
        success: false,
        message: 'Staff not found'
      });
    }

    // Auto-sync any completed clock records under 5 hours to Half-Day
    if (syncHalfDayAttendance(staff)) {
      await staff.save();
    }

    // Get today's clock record for sending to frontend
    const todayClockRecord = staff.clock?.find(c =>
      c.date && isSameDayIST(c.date, new Date())
    );

    let reportingPersonName = '-';
    if (staff.reportingPerson && staff.reportingPerson.length > 0) {
      const managers = await Staff.find({ employeeId: { $in: staff.reportingPerson } }).select('name').lean();
      if (managers && managers.length > 0) {
        reportingPersonName = managers.map(m => m.name).join(', ');
      }
    }

    res.status(200).json({
      success: true,
      data: {
        _id: staff._id,
        id: staff._id,
        name: staff.name,
        employeeId: staff.employeeId,
        department: staff.department,
        email: staff.email,
        phone: staff.phone,
        profilePic: staff.profilePic || '',
        joiningDate: staff.joiningDate,
        createdAt: staff.createdAt,
        monthlySalary: staff.monthlySalary,
        jobType: staff.jobType,
        role: staff.role,
        clock: staff.clock || [],
        work: staff.work || [],
        status: staff.status,
        clock_status: staff.clock_status,
        attendance: staff.attendance || [],
        salaryStatus: staff.salaryStatus,
        salaryHistory: staff.salaryHistory || [],
        salaryRevisions: staff.salaryRevisions || [],
        advances: staff.advances || [],
        leaves: staff.leaves || [],
        totalCasualLeaves: staff.totalCasualLeaves,
        todayClock: todayClockRecord || null,
        accountHolder: staff.accountHolder || '',
        accountNumber: staff.accountNumber || '',
        ifscCode: staff.ifscCode || '',
        bankName: staff.bankName || '',
        documents: staff.documents || [],
        reportingPerson: staff.reportingPerson || [],
        reportingPersonName,
        todaySatisfaction: staff.todaySatisfaction || 'none',
        satisfactionHistory: staff.satisfactionHistory || [],
        todayComment: staff.todayComment || '',
        commentHistory: staff.commentHistory || [],
        commentUpdatedBy: staff.commentUpdatedBy || '',
        permissions: staff.permissions || [],
        isSalaryLocked: (await isStaffSalaryLocked()) || Boolean(staff.isSalaryLocked)
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// Update staff
exports.updateStaff = async (req, res) => {
  try {
    const staff = await Staff.findOne({ _id: req.params.id, isRemoved: { $ne: true } });
    if (!staff) {
      return res.status(404).json({
        success: false,
        message: 'Staff not found'
      });
    }

    // Clean request body - remove empty strings and undefined values
    const updateData = {};
    Object.keys(req.body).forEach(key => {
      const value = req.body[key];
      if (value !== '' && value !== undefined && value !== null) {
        updateData[key] = value;
      }
    });

    // Process documents: if they are strings, convert to objects
    if (updateData.documents && Array.isArray(updateData.documents)) {
      updateData.documents = updateData.documents.map(doc => {
        if (typeof doc === 'string') {
          return { name: doc, path: '' };
        }
        return doc;
      });
    }

    // Handle salary and jobType revisions with effective date
    const newSalary = updateData.monthlySalary !== undefined ? Number(updateData.monthlySalary) : staff.monthlySalary;
    const newJobType = updateData.jobType || staff.jobType;
    const effectiveDateStr = req.body.salaryEffectiveDate || new Date().toISOString().split('T')[0];
    const effectiveDate = new Date(effectiveDateStr);

    const isSalaryChanged = updateData.monthlySalary !== undefined && Number(newSalary) !== Number(staff.monthlySalary);
    const isJobTypeChanged = updateData.jobType !== undefined && newJobType !== staff.jobType;

    if (isSalaryChanged || isJobTypeChanged || req.body.salaryEffectiveDate) {
      if (!staff.salaryRevisions) {
        staff.salaryRevisions = [];
      }

      // If salaryRevisions is empty, record initial state from joiningDate / createdAt
      if (staff.salaryRevisions.length === 0) {
        staff.salaryRevisions.push({
          effectiveDate: staff.joiningDate || staff.createdAt || new Date(2026, 0, 1),
          monthlySalary: staff.monthlySalary,
          jobType: staff.jobType
        });
      }

      const targetDateKey = effectiveDate.toISOString().split('T')[0];
      const existingIdx = staff.salaryRevisions.findIndex(r => {
        return new Date(r.effectiveDate).toISOString().split('T')[0] === targetDateKey;
      });

      if (existingIdx !== -1) {
        staff.salaryRevisions[existingIdx].monthlySalary = newSalary;
        staff.salaryRevisions[existingIdx].jobType = newJobType;
      } else {
        staff.salaryRevisions.push({
          effectiveDate: effectiveDate,
          monthlySalary: newSalary,
          jobType: newJobType
        });
      }

      staff.salaryRevisions.sort((a, b) => new Date(a.effectiveDate) - new Date(b.effectiveDate));
    }

    // Update fields from cleaned data
    Object.keys(updateData).forEach(key => {
      if (key !== 'salaryEffectiveDate') {
        staff[key] = updateData[key];
      }
    });

    // Save the staff (this will trigger pre-save middleware for password hashing)
    const updatedStaff = await staff.save();
    cache.del('staff:all');

    res.status(200).json({
      success: true,
      data: updatedStaff
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// Update staff access permissions and/or password (Admin only)
exports.updateStaffAccess = async (req, res) => {
  try {
    const { id } = req.params;
    const { permissions, password } = req.body;

    const staff = await Staff.findOne({ _id: id, isRemoved: { $ne: true } });
    if (!staff) {
      return res.status(404).json({
        success: false,
        message: 'Staff not found'
      });
    }

    if (permissions !== undefined) {
      staff.permissions = Array.isArray(permissions) ? permissions : [];
    }

    if (password && typeof password === 'string' && password.trim().length > 0) {
      staff.password = password.trim();
    }

    const updatedStaff = await staff.save();
    cache.del('staff:all');

    res.status(200).json({
      success: true,
      message: 'Access permissions and password updated successfully',
      data: {
        _id: updatedStaff._id,
        id: updatedStaff._id,
        employeeId: updatedStaff.employeeId,
        name: updatedStaff.name,
        role: updatedStaff.role,
        department: updatedStaff.department,
        permissions: updatedStaff.permissions || []
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// Delete staff
exports.deleteStaff = async (req, res) => {
  try {
    const staff = await Staff.findOne({ _id: req.params.id, isRemoved: { $ne: true } });
    if (!staff) {
      return res.status(404).json({
        success: false,
        message: 'Staff not found'
      });
    }

    staff.isRemoved = true;
    staff.removedAt = new Date();
    staff.authToken = undefined;
    staff.clock_status = 'clock_out';
    await staff.save();

    res.status(200).json({
      success: true,
      message: 'Staff moved to removed employees successfully',
      data: staff
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// Rejoin staff
exports.rejoinStaff = async (req, res) => {
  try {
    const staff = await Staff.findById(req.params.id);
    if (!staff) {
      return res.status(404).json({
        success: false,
        message: 'Staff not found'
      });
    }

    staff.isRemoved = false;
    staff.removedAt = null;

    // Clean request body - remove empty strings and undefined values
    const updateData = {};
    Object.keys(req.body).forEach(key => {
      const value = req.body[key];
      if (value !== '' && value !== undefined && value !== null) {
        updateData[key] = value;
      }
    });

    // Process documents
    if (updateData.documents && Array.isArray(updateData.documents)) {
      updateData.documents = updateData.documents.map(doc => {
        if (typeof doc === 'string') {
          return { name: doc, path: '' };
        }
        return doc;
      });
    }

    // Apply updates
    Object.keys(updateData).forEach(key => {
      staff[key] = updateData[key];
    });

    const updatedStaff = await staff.save();

    res.status(200).json({
      success: true,
      message: 'Staff member rejoined successfully',
      data: updatedStaff
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};


// Helper function to check if a date is Sunday in IST
const isSundayIST = (date = new Date()) => {
  const dayStr = date.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'Asia/Kolkata' });
  return dayStr === 'Sun';
};

// Helper function to format time in IST
const formatTime = (date = new Date()) => {
  try {
    return date.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata'
    });
  } catch (e) {
    const hours = date.getHours();
    const minutes = date.getMinutes();
    const ampm = hours >= 12 ? 'PM' : 'AM';
    const displayH = hours % 12 || 12;
    const displayM = minutes < 10 ? `0${minutes}` : minutes;
    return `${displayH < 10 ? '0' : ''}${displayH}:${displayM} ${ampm}`;
  }
};

// Helper function to parse time string to minutes since midnight
const timeToMinutes = (timeStr) => {
  if (!timeStr || typeof timeStr !== 'string') return 0;
  const clean = timeStr.trim().toUpperCase();
  const match = clean.match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
  if (!match) return 0;
  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const modifier = match[3];

  if (modifier === 'PM' && hours < 12) hours += 12;
  if (modifier === 'AM' && hours === 12) hours = 0;

  return hours * 60 + minutes;
};

// Helper function to calculate duration between two times
const calculateDuration = (clockInStr, clockOutStr) => {
  try {
    const clockInMins = timeToMinutes(clockInStr);
    const clockOutMins = timeToMinutes(clockOutStr);

    let diffMins = clockOutMins - clockInMins;
    if (diffMins < 0) diffMins += 24 * 60; // Handle overnight clock out

    const hours = Math.floor(diffMins / 60);
    const mins = diffMins % 60;

    return `${hours}h ${mins}m`;
  } catch (e) {
    console.error('Error calculating duration:', e);
    return '-';
  }
};

// Helper function to calculate total hours from all sessions in a day
const calculateTotalHours = (sessions) => {
  try {
    let totalMins = 0;
    sessions.forEach(session => {
      if (session.clockIn && session.clockOut) {
        const clockInMins = timeToMinutes(session.clockIn);
        const clockOutMins = timeToMinutes(session.clockOut);
        let diffMins = clockOutMins - clockInMins;
        if (diffMins < 0) diffMins += 24 * 60;
        totalMins += diffMins;
      }
    });

    const hours = Math.floor(totalMins / 60);
    const mins = totalMins % 60;

    return `${hours}h ${mins}m`;
  } catch (e) {
    console.error('Error calculating total hours:', e);
    return '-';
  }
};

// ========== Payout Calculation Functions ==========
const STANDARD_HOURS_PER_DAY = 8.5;
const DAYS_IN_MONTH = 30;
const EXPECTED_MONTHLY_HOURS = STANDARD_HOURS_PER_DAY * DAYS_IN_MONTH; // 255 hours

const parseTotalHours = (totalHoursStr) => {
  if (!totalHoursStr || totalHoursStr === '-') return 0;
  let hours = 0;
  let minutes = 0;
  const hMatch = totalHoursStr.match(/(\d+)\s*h/i);
  const mMatch = totalHoursStr.match(/(\d+)\s*m/i);
  if (hMatch) hours = parseInt(hMatch[1], 10);
  if (mMatch) minutes = parseInt(mMatch[1], 10);
  return hours + (minutes / 60);
};

// Helper function to sync attendance records with clock hours (under 5 hours = Half-Day)
const syncHalfDayAttendance = (staff) => {
  let modified = false;
  if (!staff || !staff.clock || !Array.isArray(staff.clock)) return modified;
  if (!Array.isArray(staff.attendance)) staff.attendance = [];

  staff.clock.forEach(clockRec => {
    if (!clockRec || !clockRec.date) return;
    const active = clockRec.sessions && clockRec.sessions.some(s => !s.clockOut);
    if (active) return;
    const hours = parseTotalHours(clockRec.totalHours);
    if (hours < 5) {
      const attIdx = staff.attendance.findIndex(a => isSameDayIST(a.date, clockRec.date));
      if (attIdx !== -1) {
        if (staff.attendance[attIdx].status !== 'On Leave' && staff.attendance[attIdx].status !== 'Half-Day') {
          staff.attendance[attIdx].status = 'Half-Day';
          modified = true;
        }
      } else {
        staff.attendance.push({
          date: clockRec.date,
          status: 'Half-Day'
        });
        modified = true;
      }
    }
  });

  if (modified) {
    staff.markModified('attendance');
  }
  return modified;
};

const getSalaryForDate = (staffInfo, date) => {
  const defaultSalary = staffInfo.monthlySalary || 0;
  const defaultJobType = staffInfo.jobType || '';
  if (!staffInfo.salaryRevisions || staffInfo.salaryRevisions.length === 0) {
    return { salary: defaultSalary, jobType: defaultJobType };
  }

  const d = new Date(date);
  d.setHours(23, 59, 59, 999);

  let activeSalary = defaultSalary;
  let activeJobType = defaultJobType;
  let found = false;

  for (let i = staffInfo.salaryRevisions.length - 1; i >= 0; i--) {
    const rev = staffInfo.salaryRevisions[i];
    const revDate = new Date(rev.effectiveDate);
    revDate.setHours(0, 0, 0, 0);

    if (revDate <= d) {
      activeSalary = rev.monthlySalary;
      activeJobType = rev.jobType || defaultJobType;
      found = true;
      break;
    }
  }

  if (!found && staffInfo.salaryRevisions.length > 0) {
    activeSalary = staffInfo.salaryRevisions[0].monthlySalary;
    activeJobType = staffInfo.salaryRevisions[0].jobType || defaultJobType;
  }

  return { salary: activeSalary, jobType: activeJobType };
};

const calculatePayout = (staffInfo) => {
  const today = new Date();
  const currentMonth = today.getMonth();
  const currentYear = today.getFullYear();

  // Determine the start day: if employee was added to the website this month, start from that date; else day 1
  const createdAt = staffInfo.createdAt ? new Date(staffInfo.createdAt) : null;
  const startDay = (
    createdAt &&
    createdAt.getMonth() === currentMonth &&
    createdAt.getFullYear() === currentYear
  ) ? createdAt.getDate() : 1;

  const monthlyClockRecords = (staffInfo.clock || []).filter(record => {
    const d = new Date(record.date);
    return d.getMonth() === currentMonth && d.getFullYear() === currentYear;
  });

  const dailyHoursMap = {};
  const creditedDates = new Set();

  monthlyClockRecords.forEach(record => {
    const dStr = new Date(record.date).toDateString();
    const actualHrs = parseTotalHours(record.totalHours);
    let hrs = 0;
    if (actualHrs > 9) {
      hrs = 8.5 + (actualHrs - 9);
    } else if (actualHrs >= 8.5) {
      hrs = 8.5;
    } else {
      hrs = actualHrs;
    }
    dailyHoursMap[dStr] = hrs;
    creditedDates.add(dStr);
  });

  // Credit 8.5 hrs for each SUNDAY in the month (from startDay up to today)
  for (let day = startDay; day <= today.getDate(); day++) {
    const d = new Date(currentYear, currentMonth, day);
    const dStr = d.toDateString();
    if (d.getDay() === 0 && !creditedDates.has(dStr)) {
      dailyHoursMap[dStr] = STANDARD_HOURS_PER_DAY;
      creditedDates.add(dStr);
    }
  }

  // Credit 8.5 hrs for each admin-declared leave day
  (staffInfo.leaves || []).forEach(leave => {
    const leaveDate = new Date(leave.date);
    const dStr = leaveDate.toDateString();
    if (
      leaveDate.getMonth() === currentMonth &&
      leaveDate.getFullYear() === currentYear &&
      leaveDate <= today &&
      !creditedDates.has(dStr)
    ) {
      dailyHoursMap[dStr] = STANDARD_HOURS_PER_DAY;
      creditedDates.add(dStr);
    }
  });

  // Credit 8.5 hrs for manual daily attendance marked as 'On Leave'
  (staffInfo.attendance || []).forEach(att => {
    const attDate = new Date(att.date);
    const dStr = attDate.toDateString();
    if (
      att.status === 'On Leave' &&
      attDate.getMonth() === currentMonth &&
      attDate.getFullYear() === currentYear &&
      attDate <= today &&
      !creditedDates.has(dStr)
    ) {
      dailyHoursMap[dStr] = STANDARD_HOURS_PER_DAY;
      creditedDates.add(dStr);
    }
  });

  // Find truly absent days
  const absentDays = [];
  for (let day = startDay; day <= today.getDate(); day++) {
    const d = new Date(currentYear, currentMonth, day);
    if (!creditedDates.has(d.toDateString())) {
      absentDays.push(d);
    }
  }

  // Find half-days from clock records (< 5 hours) or attendance records
  const halfDayDates = new Set();
  monthlyClockRecords.forEach(cr => {
    const active = cr.sessions && cr.sessions.some(s => !s.clockOut);
    const hrs = parseTotalHours(cr.totalHours);
    const d = new Date(cr.date);
    if (d <= today && !active && hrs < 5) {
      halfDayDates.add(d.toDateString());
    }
  });
  (staffInfo.attendance || []).forEach(att => {
    const d = new Date(att.date);
    if (
      att.status === 'Half-Day' &&
      d.getMonth() === currentMonth &&
      d.getFullYear() === currentYear &&
      d <= today
    ) {
      halfDayDates.add(d.toDateString());
    }
  });

  const halfDayRecords = Array.from(halfDayDates).map(dStr => ({ date: new Date(dStr), status: 'Half-Day' }));
  const halfDayLeaveUnits = Math.floor(halfDayRecords.length / 2);

  // Apply 1 FREE casual leave per month
  let casualLeaveUsed = false;

  if (absentDays.length > 0) {
    const casualLeaveDate = absentDays[0];
    const dStr = casualLeaveDate.toDateString();
    dailyHoursMap[dStr] = STANDARD_HOURS_PER_DAY;
    creditedDates.add(dStr);
    casualLeaveUsed = true;
  } else if (halfDayLeaveUnits > 0) {
    const halfDayBonusHours = STANDARD_HOURS_PER_DAY / 2; // 4.25h per half day = total 8.5h added across both half days
    for (let i = 0; i < 2; i++) {
      const hdDate = new Date(halfDayRecords[i].date);
      const dStr = hdDate.toDateString();
      const clockRecord = monthlyClockRecords.find(
        r => new Date(r.date).toDateString() === dStr
      );
      const actualHrs = clockRecord ? parseTotalHours(clockRecord.totalHours) : 0;
      dailyHoursMap[dStr] = Math.round((actualHrs + halfDayBonusHours) * 100) / 100;
    }
    casualLeaveUsed = true;
  }

  let totalPayout = 0;
  let totalHoursWorked = 0;

  Object.keys(dailyHoursMap).forEach(dStr => {
    const hrs = dailyHoursMap[dStr] || 0;
    totalHoursWorked += hrs;
    const { salary: daySalary } = getSalaryForDate(staffInfo, dStr);
    const dayHourlyRate = daySalary / EXPECTED_MONTHLY_HOURS;
    totalPayout += hrs * dayHourlyRate;
  });

  const payout = Math.round(totalPayout);
  const daysWorked = monthlyClockRecords.length;
  const currentSalary = staffInfo.monthlySalary || 0;
  const hourlyRate = currentSalary / EXPECTED_MONTHLY_HOURS;

  return {
    payout,
    totalHoursWorked: Math.round(totalHoursWorked * 100) / 100,
    daysWorked,
    hourlyRate: Math.round(hourlyRate * 100) / 100,
    fullLeaves: absentDays.length,
    halfDays: halfDayRecords.length,
    casualLeaveUsed
  };
};

// Clock In staff
exports.clockInStaff = async (req, res) => {
  try {
    console.log('=== Starting clock in ===');
    if (!req.params.id) {
      console.log('Missing staff ID');
      return res.status(400).json({ success: false, message: 'Staff ID is required' });
    }

    const now = new Date();
    
    let clockInTime;
    if (req.body.clockInTime) {
      let rawTime = req.body.clockInTime.trim();
      // Check if it's in 24-hour format (e.g. "09:30")
      const time24Pattern = /^([01]?[0-9]|2[0-3]):[0-5][0-9]$/;
      if (time24Pattern.test(rawTime)) {
        const [h, m] = rawTime.split(':').map(Number);
        const ampm = h >= 12 ? 'PM' : 'AM';
        const displayH = h % 12 || 12;
        const displayM = m < 10 ? `0${m}` : m;
        clockInTime = `${displayH < 10 ? '0' : ''}${displayH}:${displayM} ${ampm}`;
      } else {
        clockInTime = rawTime;
      }
    } else {
      clockInTime = formatTime(now);
    }
    console.log('Clock in time:', clockInTime);

    const staff = await Staff.findById(req.params.id);
    if (!staff) {
      console.log('Staff not found');
      return res.status(404).json({ success: false, message: 'Staff not found' });
    }

    console.log('Found staff:', staff._id, staff.name);
    console.log('Staff clock_status:', staff.clock_status);

    // Check if today is Sunday in IST
    if (isSundayIST(now)) {
      console.log("It's Sunday");
      return res.status(400).json({
        success: false,
        message: 'Cannot clock in/out on Sunday. Enjoy your day off!'
      });
    }

    // Check if today is a leave day in IST
    const hasLeave = staff.leaves?.some(l => isSameDayIST(l.date, now));
    const hasLeaveAttendance = staff.attendance?.some(a => isSameDayIST(a.date, now) && a.status === 'On Leave');

    if (hasLeave || hasLeaveAttendance) {
      console.log("It's a leave day");
      return res.status(400).json({
        success: false,
        message: 'Cannot clock in/out today. It is marked as leave day.'
      });
    }

    if (!Array.isArray(staff.clock)) {
      staff.clock = [];
    }

    // Check if already clocked in today (IST calendar day)
    let todayClockIndex = staff.clock.findIndex(c => isSameDayIST(c.date, now));
    console.log('Today clock index:', todayClockIndex);

    if (todayClockIndex !== -1) {
      // Clock record exists for today
      const todayClockRecord = staff.clock[todayClockIndex];
      const lastSession = todayClockRecord.sessions && todayClockRecord.sessions.length > 0
        ? todayClockRecord.sessions[todayClockRecord.sessions.length - 1]
        : null;
      console.log('Last session:', lastSession);

      // Check if last session is already clocked in (no clockOut)
      if (lastSession && !lastSession.clockOut) {
        console.log('Already clocked in');
        return res.status(400).json({
          success: false,
          message: 'Staff is already clocked in. Please clock out before clocking in again.'
        });
      }

      if (!Array.isArray(todayClockRecord.sessions)) {
        todayClockRecord.sessions = [];
      }

      // Add new session to today's clock record
      todayClockRecord.sessions.push({
        clockIn: clockInTime,
        clockOut: null,
        duration: '-'
      });
    } else {
      // Create new clock record with first session
      console.log('Creating new clock record');
      staff.clock.push({
        date: now,
        sessions: [{
          clockIn: clockInTime,
          clockOut: null,
          duration: '-'
        }],
        totalHours: '-'
      });
      todayClockIndex = staff.clock.length - 1;
    }

    staff.status = 'Present';
    staff.clock_status = 'clock_in';
    staff.markModified('clock');

    // Also ensure attendance record for today is present
    if (!Array.isArray(staff.attendance)) {
      staff.attendance = [];
    }
    const todayAttendanceIndex = staff.attendance.findIndex(a => isSameDayIST(a.date, now));
    if (todayAttendanceIndex !== -1) {
      if (staff.attendance[todayAttendanceIndex].status !== 'On Leave') {
        staff.attendance[todayAttendanceIndex].status = 'Present';
        staff.markModified('attendance');
      }
    } else {
      staff.attendance.push({
        date: now,
        status: 'Present'
      });
      staff.markModified('attendance');
    }

    const updatedStaff = await staff.save();
    console.log('Saved staff clock-in successfully');

    const updatedTodayClock = updatedStaff.clock[todayClockIndex];
    const staffObj = updatedStaff.toObject();

    // Emit Socket.IO event to notify staff of clock update
    try {
      const io = socketUtil.getIO();
      if (io) {
        io.emit(`staff-clock-update-${staffObj._id}`, {
          ...staffObj,
          id: staffObj._id,
          todayClock: updatedTodayClock
        });
      }
    } catch (err) {
      console.error('Error emitting socket event:', err);
    }

    res.status(200).json({
      success: true,
      message: 'Clocked in successfully',
      data: {
        ...staffObj,
        id: staffObj._id,
        todayClock: updatedTodayClock
      }
    });
  } catch (error) {
    console.error('=== Clock in error ===', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

// Clock out staff
exports.clockOutStaff = async (req, res) => {
  try {
    console.log('=== Starting clock out ===');
    if (!req.params.id) {
      return res.status(400).json({ success: false, message: 'Staff ID is required' });
    }

    const now = new Date();

    let clockOutTime;
    if (req.body.clockOutTime) {
      let rawTime = req.body.clockOutTime.trim();
      // Check if it's in 24-hour format (e.g. "17:30")
      const time24Pattern = /^([01]?[0-9]|2[0-3]):[0-5][0-9]$/;
      if (time24Pattern.test(rawTime)) {
        const [h, m] = rawTime.split(':').map(Number);
        const ampm = h >= 12 ? 'PM' : 'AM';
        const displayH = h % 12 || 12;
        const displayM = m < 10 ? `0${m}` : m;
        clockOutTime = `${displayH < 10 ? '0' : ''}${displayH}:${displayM} ${ampm}`;
      } else {
        clockOutTime = rawTime;
      }
    } else {
      clockOutTime = formatTime(now);
    }
    console.log('Clock out time:', clockOutTime);

    const staff = await Staff.findById(req.params.id);
    if (!staff) {
      return res.status(404).json({ success: false, message: 'Staff not found' });
    }

    // Check clock_status
    if (staff.clock_status !== 'clock_in') {
      return res.status(400).json({
        success: false,
        message: 'You must clock in first before clocking out.'
      });
    }

    // Check Sunday in IST
    if (isSundayIST(now)) {
      return res.status(400).json({
        success: false,
        message: 'Cannot clock in/out on Sunday. Enjoy your day off!'
      });
    }

    // Find the most recent clock record that has an open session (no clockOut)
    let targetClockIndex = -1;
    let targetSessionIndex = -1;

    if (Array.isArray(staff.clock)) {
      for (let i = staff.clock.length - 1; i >= 0; i--) {
        const record = staff.clock[i];
        if (Array.isArray(record.sessions)) {
          for (let j = record.sessions.length - 1; j >= 0; j--) {
            if (!record.sessions[j].clockOut) {
              targetClockIndex = i;
              targetSessionIndex = j;
              break;
            }
          }
        }
        if (targetClockIndex !== -1) break;
      }
    }

    if (targetClockIndex === -1) {
      return res.status(400).json({
        success: false,
        message: 'No open clock-in session found.'
      });
    }

    // Calculate duration and update session
    const openSession = staff.clock[targetClockIndex].sessions[targetSessionIndex];
    const sessionDuration = calculateDuration(openSession.clockIn, clockOutTime);

    staff.clock[targetClockIndex].sessions[targetSessionIndex].clockOut = clockOutTime;
    staff.clock[targetClockIndex].sessions[targetSessionIndex].duration = sessionDuration;
    staff.clock[targetClockIndex].totalHours = calculateTotalHours(staff.clock[targetClockIndex].sessions);

    staff.status = 'Clocked Out';
    staff.clock_status = 'clock_out';
    staff.markModified('clock');

    // Update attendance record directly
    const totalHoursStr = staff.clock[targetClockIndex]?.totalHours || '-';
    const actualHours = parseTotalHours(totalHoursStr);
    const attendanceStatus = (isNaN(actualHours) || actualHours < 5) ? 'Half-Day' : 'Present';

    if (!Array.isArray(staff.attendance)) {
      staff.attendance = [];
    }
    const todayAttendanceIndex = staff.attendance.findIndex(a => isSameDayIST(a.date, now));

    if (todayAttendanceIndex !== -1) {
      if (staff.attendance[todayAttendanceIndex].status !== 'On Leave') {
        staff.attendance[todayAttendanceIndex].status = attendanceStatus;
        staff.markModified('attendance');
      }
    } else {
      staff.attendance.push({ date: now, status: attendanceStatus });
      staff.markModified('attendance');
    }

    const updatedStaff = await staff.save();
    console.log('Saved staff clock-out successfully');

    const updatedTodayClock = updatedStaff.clock[targetClockIndex];
    const staffObj = updatedStaff.toObject();

    try {
      const io = socketUtil.getIO();
      if (io) {
        io.emit(`staff-clock-update-${staffObj._id}`, {
          ...staffObj,
          id: staffObj._id,
          todayClock: updatedTodayClock
        });
      }
    } catch (err) {
      console.error('Error emitting socket event:', err);
    }

    res.status(200).json({
      success: true,
      message: 'Clocked out successfully',
      data: {
        ...staffObj,
        id: staffObj._id,
        todayClock: updatedTodayClock
      }
    });
  } catch (error) {
    console.error('=== Clock out error ===', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

// Clock out all staff currently clocked in
exports.clockOutAllStaff = async (req, res) => {
  try {
    console.log('=== Starting clock out all ===');
    const { clockOutTime: rawInputTime, staffIds } = req.body || {};

    const now = new Date();

    let clockOutTime;
    if (rawInputTime) {
      let rawTime = rawInputTime.trim();
      const time24Pattern = /^([01]?[0-9]|2[0-3]):[0-5][0-9]$/;
      if (time24Pattern.test(rawTime)) {
        const [h, m] = rawTime.split(':').map(Number);
        const ampm = h >= 12 ? 'PM' : 'AM';
        const displayH = h % 12 || 12;
        const displayM = m < 10 ? `0${m}` : m;
        clockOutTime = `${displayH < 10 ? '0' : ''}${displayH}:${displayM} ${ampm}`;
      } else {
        clockOutTime = rawTime;
      }
    } else {
      clockOutTime = formatTime(now);
    }
    console.log('Bulk clock out time:', clockOutTime);

    const filter = { isRemoved: { $ne: true }, clock_status: 'clock_in' };
    if (Array.isArray(staffIds) && staffIds.length > 0) {
      filter._id = { $in: staffIds };
    }

    const clockedInStaff = await Staff.find(filter);

    if (!clockedInStaff || clockedInStaff.length === 0) {
      return res.status(200).json({
        success: true,
        message: 'No staff members are currently clocked in.',
        count: 0,
        data: []
      });
    }

    const updatedStaffList = [];
    let io = null;
    try {
      io = socketUtil.getIO();
    } catch (e) {
      // socket might not be initialized
    }

    for (const staff of clockedInStaff) {
      let targetClockIndex = -1;
      let targetSessionIndex = -1;

      if (Array.isArray(staff.clock)) {
        for (let i = staff.clock.length - 1; i >= 0; i--) {
          const record = staff.clock[i];
          if (Array.isArray(record.sessions)) {
            for (let j = record.sessions.length - 1; j >= 0; j--) {
              if (!record.sessions[j].clockOut) {
                targetClockIndex = i;
                targetSessionIndex = j;
                break;
              }
            }
          }
          if (targetClockIndex !== -1) break;
        }
      }

      if (targetClockIndex !== -1 && targetSessionIndex !== -1) {
        const openSession = staff.clock[targetClockIndex].sessions[targetSessionIndex];
        const sessionDuration = calculateDuration(openSession.clockIn, clockOutTime);

        staff.clock[targetClockIndex].sessions[targetSessionIndex].clockOut = clockOutTime;
        staff.clock[targetClockIndex].sessions[targetSessionIndex].duration = sessionDuration;
        staff.clock[targetClockIndex].totalHours = calculateTotalHours(staff.clock[targetClockIndex].sessions);
      }

      staff.status = 'Clocked Out';
      staff.clock_status = 'clock_out';
      staff.markModified('clock');

      const updatedTodayClock = targetClockIndex !== -1 ? staff.clock[targetClockIndex] : null;

      // Update attendance record directly
      const totalHoursStr = updatedTodayClock?.totalHours || '-';
      const actualHours = parseTotalHours(totalHoursStr);
      const attendanceStatus = (isNaN(actualHours) || actualHours < 5) ? 'Half-Day' : 'Present';

      if (!Array.isArray(staff.attendance)) {
        staff.attendance = [];
      }
      const todayAttendanceIndex = staff.attendance.findIndex(a => isSameDayIST(a.date, now));

      if (todayAttendanceIndex !== -1) {
        if (staff.attendance[todayAttendanceIndex].status !== 'On Leave') {
          staff.attendance[todayAttendanceIndex].status = attendanceStatus;
          staff.markModified('attendance');
        }
      } else {
        staff.attendance.push({ date: now, status: attendanceStatus });
        staff.markModified('attendance');
      }

      const updatedStaff = await staff.save();
      const staffObj = updatedStaff.toObject();

      if (io) {
        try {
          io.emit(`staff-clock-update-${staffObj._id}`, {
            ...staffObj,
            id: staffObj._id,
            todayClock: targetClockIndex !== -1 ? updatedStaff.clock[targetClockIndex] : null
          });
        } catch (err) {
          console.error('Error emitting socket event:', err);
        }
      }

      updatedStaffList.push(staffObj);
    }

    res.status(200).json({
      success: true,
      message: `Successfully clocked out ${updatedStaffList.length} staff member(s)`,
      count: updatedStaffList.length,
      data: updatedStaffList
    });
  } catch (error) {
    console.error('=== Bulk clock out error ===', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

// Update today's work
exports.updateTodayWork = async (req, res) => {
  try {
    const { todayWork, tasks: incomingTasks, taskIndex, taskId, taskName } = req.body;
    const now = new Date();

    const staff = await Staff.findById(req.params.id);
    if (!staff) {
      return res.status(404).json({ success: false, message: 'Staff not found' });
    }

    // Check if today's work record exists
    const { start: todayStart, end: todayEnd } = getTodayRangeIST(now);

    // Find all work entries matching today in IST
    const todayWorkIndices = [];
    if (staff.work && staff.work.length > 0) {
      staff.work.forEach((w, index) => {
        if (!w || !w.date) return;
        if (isSameDayIST(w.date, now)) {
          todayWorkIndices.push(index);
        }
      });
    }

    let existingTasks = [];
    if (todayWorkIndices.length > 0 && staff.work[todayWorkIndices[0]]?.tasks) {
      existingTasks = staff.work[todayWorkIndices[0]].tasks;
    }

    // Determine target tasks
    let tasks = [];
    if (Array.isArray(incomingTasks)) {
      tasks = incomingTasks;
    } else if (taskId || taskName) {
      tasks = existingTasks.filter(t => {
        if (taskId && t._id && String(t._id) === String(taskId)) return false;
        if (taskName && normalizeTaskName(t.name) === normalizeTaskName(taskName)) return false;
        return true;
      });
    } else if (typeof taskIndex === 'number' && taskIndex >= 0 && taskIndex < existingTasks.length) {
      tasks = existingTasks.filter((_, idx) => idx !== taskIndex);
    } else if (typeof todayWork === 'string') {
      const taskNames = todayWork.split(',').map(t => t.trim()).filter(t => t.length > 0);
      if (existingTasks.length > 0) {
        tasks = taskNames.map(name => {
          const norm = normalizeTaskName(name);
          const existing = existingTasks.find(t => normalizeTaskName(t.name) === norm);
          // Preserve existing task and its completed status so approval is NEVER wiped!
          return existing ? existing : { name, completed: false };
        });
      } else {
        tasks = taskNames.map(name => ({ name, completed: false }));
      }
    } else {
      tasks = existingTasks;
    }

    // Check if a task is being removed
    if (tasks.length < existingTasks.length) {
      const allowedEmployeeIds = ['RW-9752', 'RW-1702'];
      const reqEmployeeId = req.user?.employeeId || req.body?.employeeId || req.body?.managerEmployeeId || req.body?.managerId;
      const reqRole = (req.user?.role || req.body?.managerRole || req.body?.role || '').toLowerCase();

      let isAllowed = allowedEmployeeIds.includes(reqEmployeeId);

      // Check admin / superadmin / subadmin / adminPanelAccess
      if (!isAllowed && (
        reqRole === 'admin' ||
        reqRole === 'superadmin' ||
        reqRole === 'subadmin' ||
        req.user?.isAdmin ||
        req.body?.isAdmin === true ||
        req.body?.isAdmin === 'true' ||
        req.body?.adminPanelAccess === true
      )) {
        isAllowed = true;
      }

      // Check token in Authorization header or cookies to verify if requester is Admin / Admin panel user
      if (!isAllowed) {
        let token = null;
        if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
          token = req.headers.authorization.split(' ')[1];
        } else if (req.cookies && (req.cookies.token || req.cookies.jwt)) {
          token = req.cookies.token || req.cookies.jwt;
        }

        if (token) {
          try {
            const decoded = jwt.verify(token, process.env.SECRET_KEY || 'default_secret');
            if (decoded) {
              const dRole = (decoded.role || '').toLowerCase();
              if (dRole === 'admin' || dRole === 'superadmin' || dRole === 'subadmin' || decoded.isAdmin) {
                isAllowed = true;
              } else if (decoded.id) {
                const adminUser = await Admin.findById(decoded.id).select('_id role isActive').lean();
                if (adminUser && adminUser.isActive !== false) {
                  isAllowed = true;
                }
              }
            }
          } catch (tErr) {
            // Token verification failed or not an admin JWT
          }
        }
      }

      // Check if requester has a TL (Team Leader) role
      if (!isAllowed && (reqRole.includes('tl') || reqRole.includes('team leader'))) {
        isAllowed = true;
      }

      // Check if target staff reports to this requester
      if (!isAllowed && reqEmployeeId && staff.reportingPerson) {
        const reportingList = Array.isArray(staff.reportingPerson)
          ? staff.reportingPerson
          : [staff.reportingPerson];
        if (reportingList.includes(reqEmployeeId)) {
          isAllowed = true;
        }
      }

      // If still not determined, query manager staff from DB to check role and reporting
      if (!isAllowed && reqEmployeeId) {
        const managerStaff = await Staff.findOne({ employeeId: reqEmployeeId });
        if (managerStaff) {
          const mRole = (managerStaff.role || '').toLowerCase();
          if (mRole.includes('tl') || mRole.includes('team leader') || mRole === 'admin') {
            isAllowed = true;
          }
          if (staff.reportingPerson && staff.reportingPerson.includes(reqEmployeeId)) {
            isAllowed = true;
          }
        }
      }

      if (!isAllowed) {
        return res.status(403).json({
          success: false,
          message: 'Access Denied: Only Team Leaders (TL) or authorized management can remove daily work tasks.'
        });
      }
    }

    // Update staff work record cleanly and atomically
    if (todayWorkIndices.length > 0) {
      const mainIndex = todayWorkIndices[0];
      staff.work[mainIndex].tasks = tasks;

      // Remove any duplicate today entries
      if (todayWorkIndices.length > 1) {
        for (let i = todayWorkIndices.length - 1; i > 0; i--) {
          staff.work.splice(todayWorkIndices[i], 1);
        }
      }
    } else {
      staff.work.push({ tasks, date: now });
    }

    staff.markModified('work');
    let updatedStaff = null;
    let saveRetries = 3;
    while (saveRetries > 0) {
      try {
        updatedStaff = await staff.save();
        break;
      } catch (saveErr) {
        if ((saveErr.name === 'VersionError' || saveErr.message?.includes('No matching document')) && saveRetries > 1) {
          saveRetries--;
          const freshStaff = await Staff.findById(req.params.id);
          if (!freshStaff) throw saveErr;
          staff = freshStaff;
          const freshTodayIndices = [];
          if (staff.work && staff.work.length > 0) {
            staff.work.forEach((w, index) => {
              if (w && w.date && isSameDayIST(w.date, now)) freshTodayIndices.push(index);
            });
          }
          if (freshTodayIndices.length > 0) {
            const freshExisting = staff.work[freshTodayIndices[0]].tasks || [];
            tasks = tasks.map(t => {
              const ex = freshExisting.find(fe => normalizeTaskName(fe.name) === normalizeTaskName(t.name));
              return (ex && ex.completed) ? { ...t, completed: true } : t;
            });
            staff.work[freshTodayIndices[0]].tasks = tasks;
            for (let i = freshTodayIndices.length - 1; i > 0; i--) {
              staff.work.splice(freshTodayIndices[i], 1);
            }
          } else {
            staff.work.push({ tasks, date: now });
          }
          staff.markModified('work');
          continue;
        }
        throw saveErr;
      }
    }

    // Also sync AssignedWorkReport if one exists for today
    try {
      const regularTasks = tasks.filter(t => !t.isExtra);
      const extraTasks = tasks.filter(t => t.isExtra);
      const completedRegular = regularTasks.filter(t => t.completed).length;
      const completedExtra = extraTasks.filter(t => t.completed).length;
      const totalRegular = regularTasks.length;
      let progressPercentage = 0;
      let bonusProgressPercentage = 0;
      let totalProgressPercentage = 0;
      if (totalRegular > 0) {
        progressPercentage = Math.round((completedRegular / totalRegular) * 100);
        bonusProgressPercentage = Math.round((completedExtra / totalRegular) * 100);
        totalProgressPercentage = progressPercentage + bonusProgressPercentage;
      } else if (completedExtra > 0) {
        bonusProgressPercentage = completedExtra * 25;
        totalProgressPercentage = bonusProgressPercentage;
      }

      await AssignedWorkReport.findOneAndUpdate(
        { staffId: staff._id, date: { $gte: todayStart, $lt: todayEnd } },
        {
          $set: {
            tasks,
            progressPercentage,
            bonusProgressPercentage,
            totalProgressPercentage
          }
        }
      );
    } catch (reportErr) {
      console.error('Error syncing AssignedWorkReport in updateTodayWork:', reportErr);
    }

    // Flush all staff cache so admin side and other endpoints immediately reflect the change
    try {
      cache.flushByPrefix('staff:');
      cache.del('staff:all');
    } catch (cacheErr) {
      console.error('Error flushing staff cache in updateTodayWork:', cacheErr);
    }

    // Emit socket event
    const staffObj = updatedStaff.toObject();
    const updatedTodayClock = staffObj.clock?.find(c =>
      c.date && isSameDayIST(c.date, now)
    );
    const updatedTodayWork = staffObj.work?.find(w =>
      w.date && isSameDayIST(w.date, now)
    );

    try {
      const io = socketUtil.getIO();
      io.emit(`staff-clock-update-${staffObj._id}`, {
        ...staffObj,
        id: staffObj._id,
        todayClock: updatedTodayClock,
        todayTasks: updatedTodayWork ? updatedTodayWork.tasks : []
      });
      io.emit('staff-work-updated', {
        staffId: staffObj._id,
        todayTasks: updatedTodayWork ? updatedTodayWork.tasks : []
      });
    } catch (err) {
      console.error('Error emitting socket event:', err);
    }

    res.status(200).json({
      success: true,
      message: 'Today\'s work updated successfully',
      data: updatedStaff
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

// Toggle task completion status
exports.toggleTaskComplete = async (req, res) => {
  try {
    const { taskIndex, taskId, taskName, completed: targetCompleted } = req.body;
    const staffId = req.params.id;
    const now = new Date();
    const { start: todayStart, end: todayEnd } = getTodayRangeIST(now);

    let staff = null;
    let updatedStaff = null;
    let mainIndex = 0;
    let targetTask = null;
    let retries = 3;

    while (retries > 0) {
      staff = await Staff.findById(staffId);
      if (!staff) {
        return res.status(404).json({ success: false, message: 'Staff not found' });
      }

      if (!staff.work) {
        staff.work = [];
      }

      // Find all work entries matching today in IST
      let todayWorkIndices = [];
      staff.work.forEach((w, index) => {
        if (w && w.date && isSameDayIST(w.date, now)) {
          todayWorkIndices.push(index);
        }
      });

      // Fallback: if not found by IST, check if any work entry has this task (by taskId or taskName)
      if (todayWorkIndices.length === 0) {
        if (taskId || taskName) {
          staff.work.forEach((w, index) => {
            if (w && Array.isArray(w.tasks)) {
              const hasTask = w.tasks.some(t =>
                (taskId && t._id && String(t._id) === String(taskId)) ||
                (taskName && normalizeTaskName(t.name) === normalizeTaskName(taskName))
              );
              if (hasTask) todayWorkIndices.push(index);
            }
          });
        }
        if (todayWorkIndices.length === 0 && staff.work.length > 0) {
          const lastEntry = staff.work[staff.work.length - 1];
          if (lastEntry && lastEntry.date && (now - new Date(lastEntry.date)) < 24 * 60 * 60 * 1000) {
            todayWorkIndices.push(staff.work.length - 1);
          }
        }
      }

      if (todayWorkIndices.length === 0) {
        return res.status(404).json({ success: false, message: 'No work record found for today' });
      }

      mainIndex = todayWorkIndices[0];

      // Consolidate duplicate today entries if any exist
      if (todayWorkIndices.length > 1) {
        const consolidatedTasks = [...(staff.work[mainIndex].tasks || [])];
        const seenNames = new Set(consolidatedTasks.map(t => normalizeTaskName(t.name)));

        for (let i = 1; i < todayWorkIndices.length; i++) {
          const dupTasks = staff.work[todayWorkIndices[i]]?.tasks || [];
          dupTasks.forEach(task => {
            const norm = normalizeTaskName(task.name);
            if (!seenNames.has(norm)) {
              seenNames.add(norm);
              consolidatedTasks.push(task);
            } else if (task.completed) {
              const ex = consolidatedTasks.find(ct => normalizeTaskName(ct.name) === norm);
              if (ex) ex.completed = true;
            }
          });
        }
        staff.work[mainIndex].tasks = consolidatedTasks;

        for (let i = todayWorkIndices.length - 1; i > 0; i--) {
          staff.work.splice(todayWorkIndices[i], 1);
        }
      }

      const tasksList = staff.work[mainIndex].tasks || [];
      targetTask = null;

      // 1. Match by taskId (_id)
      if (taskId) {
        targetTask = tasksList.find(t => t._id && String(t._id) === String(taskId));
      }

      // 2. Match by taskName (normalized to ignore spaces vs dashes and casing)
      if (!targetTask && taskName) {
        const normTarget = normalizeTaskName(taskName);
        targetTask = tasksList.find(t => normalizeTaskName(t.name) === normTarget);
      }

      // 3. Match by taskIndex
      if (!targetTask && typeof taskIndex === 'number' && taskIndex >= 0 && taskIndex < tasksList.length) {
        targetTask = tasksList[taskIndex];
      }

      if (!targetTask) {
        return res.status(404).json({ success: false, message: 'Task not found' });
      }

      // Set target completed status (idempotent if targetCompleted is passed)
      if (typeof targetCompleted === 'boolean') {
        targetTask.completed = targetCompleted;
      } else {
        targetTask.completed = !targetTask.completed;
      }

      staff.markModified('work');

      try {
        updatedStaff = await staff.save();
        break; // Save succeeded!
      } catch (saveErr) {
        if ((saveErr.name === 'VersionError' || saveErr.message?.includes('No matching document')) && retries > 1) {
          retries--;
          await new Promise(r => setTimeout(r, 60 * (4 - retries)));
          continue;
        }
        throw saveErr;
      }
    }

    const todayWork = updatedStaff.work?.find(w => w.date && isSameDayIST(w.date, now));

    // Update AssignedWorkReport if one exists for today
    try {
      const regularTasks = (staff.work[mainIndex].tasks || []).filter(t => !t.isExtra);
      const extraTasks = (staff.work[mainIndex].tasks || []).filter(t => t.isExtra);
      const completedRegular = regularTasks.filter(t => t.completed).length;
      const completedExtra = extraTasks.filter(t => t.completed).length;
      const totalRegular = regularTasks.length;
      let progressPercentage = 0;
      let bonusProgressPercentage = 0;
      let totalProgressPercentage = 0;
      if (totalRegular > 0) {
        progressPercentage = Math.round((completedRegular / totalRegular) * 100);
        bonusProgressPercentage = Math.round((completedExtra / totalRegular) * 100);
        totalProgressPercentage = progressPercentage + bonusProgressPercentage;
      } else if (completedExtra > 0) {
        bonusProgressPercentage = completedExtra * 25;
        totalProgressPercentage = bonusProgressPercentage;
      }

      await AssignedWorkReport.findOneAndUpdate(
        { staffId: staff._id, date: { $gte: todayStart, $lt: todayEnd } },
        {
          $set: {
            tasks: staff.work[mainIndex].tasks,
            progressPercentage,
            bonusProgressPercentage,
            totalProgressPercentage
          }
        }
      );
    } catch (reportErr) {
      console.error('Error syncing AssignedWorkReport in toggleTaskComplete:', reportErr);
    }

    // Emit socket event
    const staffObj = updatedStaff.toObject();
    try {
      const io = socketUtil.getIO();
      io.emit(`staff-clock-update-${staffObj._id}`, {
        ...staffObj,
        id: staffObj._id,
        todayClock: todayWork,
        todayTasks: todayWork?.tasks || []
      });
      io.emit('staff-work-updated', {
        staffId: staffObj._id,
        work: todayWork,
        tasks: todayWork?.tasks || []
      });
    } catch (err) {
      console.error('Error emitting socket event:', err);
    }

    try {
      cache.flushByPrefix('staff:');
      cache.del('staff:all');
    } catch (cacheErr) {
      console.error('Error flushing staff cache:', cacheErr);
    }

    const todayWorks = (staffObj.work || []).filter(w => w && w.date && isSameDayIST(w.date, now));

    res.status(200).json({
      success: true,
      message: 'Task status updated',
      data: {
        ...staffObj,
        work: todayWorks.length > 0 ? todayWorks : (staffObj.work?.slice(-1) || [])
      }
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

// Approve all tasks for today across all active staff (or filtered staffIds)
exports.approveAllTasks = async (req, res) => {
  try {
    const { staffIds } = req.body || {};
    const now = new Date();
    const { start: todayStart, end: todayEnd } = getTodayRangeIST(now);

    const filter = { isRemoved: { $ne: true } };
    if (Array.isArray(staffIds) && staffIds.length > 0) {
      filter._id = { $in: staffIds };
    }

    const allStaff = await Staff.find(filter);
    let totalUpdatedStaff = 0;
    let totalApprovedTasks = 0;

    for (const staff of allStaff) {
      if (!staff.work || staff.work.length === 0) continue;

      // Find ALL work entries matching today in IST
      const todayIndices = [];
      staff.work.forEach((w, idx) => {
        if (w && w.date && isSameDayIST(w.date, now)) {
          todayIndices.push(idx);
        }
      });

      if (todayIndices.length === 0) continue;

      let staffTasksChanged = 0;

      // Mark ALL tasks across ALL today entries as completed
      todayIndices.forEach(idx => {
        const w = staff.work[idx];
        if (Array.isArray(w.tasks)) {
          w.tasks.forEach(task => {
            if (!task.completed) {
              task.completed = true;
              staffTasksChanged++;
            }
          });
        }
      });

      // Consolidate duplicate today entries if there are multiple
      if (todayIndices.length > 1) {
        const mainIdx = todayIndices[0];
        const consolidatedTasks = [...(staff.work[mainIdx].tasks || [])];
        const seenNames = new Set(consolidatedTasks.map(t => normalizeTaskName(t.name)));

        for (let i = 1; i < todayIndices.length; i++) {
          const duplicateIdx = todayIndices[i];
          const dupTasks = staff.work[duplicateIdx]?.tasks || [];
          dupTasks.forEach(task => {
            const normalizedName = normalizeTaskName(task.name);
            if (!seenNames.has(normalizedName)) {
              seenNames.add(normalizedName);
              consolidatedTasks.push(task);
            }
          });
        }

        staff.work[mainIdx].tasks = consolidatedTasks;

        for (let i = todayIndices.length - 1; i > 0; i--) {
          staff.work.splice(todayIndices[i], 1);
        }
      }

      if (staffTasksChanged > 0 || todayIndices.length > 1) {
        staff.markModified('work');
        let updatedStaff = null;
        let saveRetries = 3;
        while (saveRetries > 0) {
          try {
            updatedStaff = await staff.save();
            break;
          } catch (err) {
            if ((err.name === 'VersionError' || err.message?.includes('No matching document')) && saveRetries > 1) {
              saveRetries--;
              const fresh = await Staff.findById(staff._id);
              if (!fresh) break;
              staff = fresh;
              const freshTodayIndices = [];
              (staff.work || []).forEach((w, idx) => {
                if (w && w.date && isSameDayIST(w.date, now)) freshTodayIndices.push(idx);
              });
              freshTodayIndices.forEach(idx => {
                (staff.work[idx].tasks || []).forEach(t => { t.completed = true; });
              });
              staff.markModified('work');
              continue;
            }
            console.error('Error saving staff in approveAllTasks:', err);
            break;
          }
        }
        if (!updatedStaff) continue;

        totalUpdatedStaff++;
        totalApprovedTasks += staffTasksChanged;

        const mainWork = updatedStaff.work.find(w => w.date && isSameDayIST(w.date, now));

        // Emit socket event for real-time sync with staff/mobile app
        const staffObj = updatedStaff.toObject();
        try {
          const io = socketUtil.getIO();
          io.emit(`staff-clock-update-${staffObj._id}`, {
            ...staffObj,
            id: staffObj._id,
            todayClock: mainWork,
            todayTasks: mainWork?.tasks || []
          });
          io.emit('staff-work-updated', {
            staffId: staffObj._id,
            work: mainWork,
            tasks: mainWork?.tasks || []
          });
        } catch (err) {
          console.error('Error emitting socket event for staff:', staffObj._id, err);
        }

        // Update AssignedWorkReport for today
        try {
          if (mainWork && mainWork.tasks) {
            const regularTasks = mainWork.tasks.filter(t => !t.isExtra);
            const extraTasks = mainWork.tasks.filter(t => t.isExtra);
            const completedRegular = regularTasks.filter(t => t.completed).length;
            const completedExtra = extraTasks.filter(t => t.completed).length;
            const totalRegular = regularTasks.length;
            let progressPercentage = 100;
            if (totalRegular > 0) {
              const baseProgress = Math.round((completedRegular / totalRegular) * 100);
              const bonusProgress = Math.round((completedExtra / totalRegular) * 100);
              progressPercentage = baseProgress + bonusProgress;
            } else if (completedExtra > 0) {
              progressPercentage = completedExtra * 25;
            }

            await AssignedWorkReport.findOneAndUpdate(
              { staffId: staff._id, date: { $gte: todayStart, $lt: todayEnd } },
              {
                $set: {
                  tasks: mainWork.tasks,
                  progressPercentage,
                  bonusProgressPercentage: progressPercentage - (totalRegular > 0 ? 100 : 0),
                  totalProgressPercentage: progressPercentage
                }
              }
            );
          }
        } catch (reportErr) {
          console.error('Error updating work report:', reportErr);
        }
      }
    }

    try {
      cache.flushByPrefix('staff:');
      cache.del('staff:all');
    } catch (cacheErr) {
      console.error('Error flushing staff cache:', cacheErr);
    }

    res.status(200).json({
      success: true,
      message: `Successfully approved ${totalApprovedTasks} tasks across ${totalUpdatedStaff} staff members`,
      totalUpdatedStaff,
      totalApprovedTasks
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Approve all tasks for a specific staff member for today
exports.approveStaffTasks = async (req, res) => {
  try {
    const staffId = req.params.id;
    let staff = null;
    let updatedStaff = null;
    let approvedCount = 0;
    let retries = 3;

    while (retries > 0) {
      staff = await Staff.findById(staffId);
      if (!staff) {
        return res.status(404).json({ success: false, message: 'Staff not found' });
      }

      const todayIndices = [];
      if (staff.work && staff.work.length > 0) {
        staff.work.forEach((w, idx) => {
          if (w && w.date && isSameDayIST(w.date, now)) {
            todayIndices.push(idx);
          }
        });
      }

      if (todayIndices.length === 0 && staff.work && staff.work.length > 0) {
        const lastEntry = staff.work[staff.work.length - 1];
        if (lastEntry && lastEntry.date && (now - new Date(lastEntry.date)) < 24 * 60 * 60 * 1000) {
          todayIndices.push(staff.work.length - 1);
        }
      }

      if (todayIndices.length === 0) {
        return res.status(404).json({ success: false, message: 'No tasks found for today' });
      }

      approvedCount = 0;
      todayIndices.forEach(idx => {
        const w = staff.work[idx];
        if (Array.isArray(w.tasks)) {
          w.tasks.forEach(task => {
            if (!task.completed) {
              task.completed = true;
              approvedCount++;
            }
          });
        }
      });

      // Consolidate duplicate today entries if any
      if (todayIndices.length > 1) {
        const mainIdx = todayIndices[0];
        const consolidatedTasks = [...(staff.work[mainIdx].tasks || [])];
        const seenNames = new Set(consolidatedTasks.map(t => normalizeTaskName(t.name)));

        for (let i = 1; i < todayIndices.length; i++) {
          const duplicateIdx = todayIndices[i];
          const dupTasks = staff.work[duplicateIdx]?.tasks || [];
          dupTasks.forEach(task => {
            const normalizedName = normalizeTaskName(task.name);
            if (!seenNames.has(normalizedName)) {
              seenNames.add(normalizedName);
              consolidatedTasks.push(task);
            }
          });
        }

        staff.work[mainIdx].tasks = consolidatedTasks;

        for (let i = todayIndices.length - 1; i > 0; i--) {
          staff.work.splice(todayIndices[i], 1);
        }
      }

      staff.markModified('work');

      try {
        updatedStaff = await staff.save();
        break;
      } catch (saveErr) {
        if ((saveErr.name === 'VersionError' || saveErr.message?.includes('No matching document')) && retries > 1) {
          retries--;
          await new Promise(r => setTimeout(r, 60 * (4 - retries)));
          continue;
        }
        throw saveErr;
      }
    }

    const mainWork = updatedStaff.work.find(w => w.date && isSameDayIST(w.date, now));

    // Emit socket event
    const staffObj = updatedStaff.toObject();
    try {
      const io = socketUtil.getIO();
      io.emit(`staff-clock-update-${staffObj._id}`, {
        ...staffObj,
        id: staffObj._id,
        todayClock: mainWork,
        todayTasks: mainWork?.tasks || []
      });
      io.emit('staff-work-updated', {
        staffId: staffObj._id,
        work: mainWork,
        tasks: mainWork?.tasks || []
      });
    } catch (err) {
      console.error('Error emitting socket event:', err);
    }

    // Update AssignedWorkReport if exists
    try {
      if (mainWork && mainWork.tasks) {
        const regularTasks = mainWork.tasks.filter(t => !t.isExtra);
        const extraTasks = mainWork.tasks.filter(t => t.isExtra);
        const completedRegular = regularTasks.filter(t => t.completed).length;
        const completedExtra = extraTasks.filter(t => t.completed).length;
        const totalRegular = regularTasks.length;
        let progressPercentage = 100;
        if (totalRegular > 0) {
          const baseProgress = Math.round((completedRegular / totalRegular) * 100);
          const bonusProgress = Math.round((completedExtra / totalRegular) * 100);
          progressPercentage = baseProgress + bonusProgress;
        } else if (completedExtra > 0) {
          progressPercentage = completedExtra * 25;
        }

        await AssignedWorkReport.findOneAndUpdate(
          { staffId: staff._id, date: { $gte: todayStart, $lt: todayEnd } },
          {
            $set: {
              tasks: mainWork.tasks,
              progressPercentage,
              bonusProgressPercentage: progressPercentage - (totalRegular > 0 ? 100 : 0),
              totalProgressPercentage: progressPercentage
            }
          }
        );
      }
    } catch (reportErr) {
      console.error('Error updating work report:', reportErr);
    }

    try {
      cache.flushByPrefix('staff:');
      cache.del('staff:all');
    } catch (cacheErr) {
      console.error('Error flushing staff cache:', cacheErr);
    }

    const todayWorks = (staffObj.work || []).filter(w => w && w.date && isSameDayIST(w.date, now));

    res.status(200).json({
      success: true,
      message: `Approved ${approvedCount} tasks for ${staff.name}`,
      data: {
        ...staffObj,
        work: todayWorks.length > 0 ? todayWorks : (staffObj.work?.slice(-1) || [])
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Add extra task (admin-only)
exports.addExtraTask = async (req, res) => {
  try {
    const { taskName } = req.body;
    const staffId = req.params.id;

    const staff = await Staff.findById(staffId);
    if (!staff) {
      return res.status(404).json({ success: false, message: 'Staff not found' });
    }

    const now = new Date();
    const { start: todayStart, end: todayEnd } = getTodayRangeIST(now);

    const todayWorkIndices = [];
    if (staff.work && staff.work.length > 0) {
      staff.work.forEach((w, index) => {
        if (w && w.date && isSameDayIST(w.date, now)) {
          todayWorkIndices.push(index);
        }
      });
    }

    if (todayWorkIndices.length > 0) {
      const mainIndex = todayWorkIndices[0];
      if (!staff.work[mainIndex].tasks) {
        staff.work[mainIndex].tasks = [];
      }
      staff.work[mainIndex].tasks.push({
        name: taskName,
        completed: false,
        isExtra: true
      });

      // Consolidate duplicates if any
      if (todayWorkIndices.length > 1) {
        for (let i = 1; i < todayWorkIndices.length; i++) {
          const dupTasks = staff.work[todayWorkIndices[i]]?.tasks || [];
          dupTasks.forEach(task => {
            staff.work[mainIndex].tasks.push(task);
          });
        }
        for (let i = todayWorkIndices.length - 1; i > 0; i--) {
          staff.work.splice(todayWorkIndices[i], 1);
        }
      }
    } else {
      if (!staff.work) staff.work = [];
      staff.work.push({
        tasks: [{ name: taskName, completed: false, isExtra: true }],
        date: now
      });
    }

    staff.markModified('work');
    let updatedStaff = null;
    let saveRetries = 3;
    while (saveRetries > 0) {
      try {
        updatedStaff = await staff.save();
        break;
      } catch (saveErr) {
        if ((saveErr.name === 'VersionError' || saveErr.message?.includes('No matching document')) && saveRetries > 1) {
          saveRetries--;
          const freshStaff = await Staff.findById(staffId);
          if (!freshStaff) throw saveErr;
          staff = freshStaff;
          const freshIndices = [];
          (staff.work || []).forEach((w, index) => {
            if (w && w.date && isSameDayIST(w.date, now)) freshIndices.push(index);
          });
          if (freshIndices.length > 0) {
            if (!staff.work[freshIndices[0]].tasks) staff.work[freshIndices[0]].tasks = [];
            staff.work[freshIndices[0]].tasks.push({ name: taskName, completed: false, isExtra: true });
          } else {
            if (!staff.work) staff.work = [];
            staff.work.push({ tasks: [{ name: taskName, completed: false, isExtra: true }], date: now });
          }
          staff.markModified('work');
          continue;
        }
        throw saveErr;
      }
    }

    // Emit socket event
    const staffObj = updatedStaff.toObject();
    const updatedTodayClock = staffObj.work?.find(w =>
      w.date && isSameDayIST(w.date, now)
    );

    // Update AssignedWorkReport if exists
    try {
      if (updatedTodayClock && updatedTodayClock.tasks) {
        const regularTasks = updatedTodayClock.tasks.filter(t => !t.isExtra);
        const extraTasks = updatedTodayClock.tasks.filter(t => t.isExtra);
        const completedRegular = regularTasks.filter(t => t.completed).length;
        const completedExtra = extraTasks.filter(t => t.completed).length;
        const totalRegular = regularTasks.length;
        let progressPercentage = 0;
        let bonusProgressPercentage = 0;
        let totalProgressPercentage = 0;
        if (totalRegular > 0) {
          progressPercentage = Math.round((completedRegular / totalRegular) * 100);
          bonusProgressPercentage = Math.round((completedExtra / totalRegular) * 100);
          totalProgressPercentage = progressPercentage + bonusProgressPercentage;
        } else if (completedExtra > 0) {
          bonusProgressPercentage = completedExtra * 25;
          totalProgressPercentage = bonusProgressPercentage;
        }

        await AssignedWorkReport.findOneAndUpdate(
          { staffId: staff._id, date: { $gte: todayStart, $lt: todayEnd } },
          {
            $set: {
              tasks: updatedTodayClock.tasks,
              progressPercentage,
              bonusProgressPercentage,
              totalProgressPercentage
            }
          }
        );
      }
    } catch (reportErr) {
      console.error('Error updating AssignedWorkReport in addExtraTask:', reportErr);
    }

    try {
      const io = socketUtil.getIO();
      io.emit(`staff-clock-update-${staffObj._id}`, {
        ...staffObj,
        id: staffObj._id,
        todayClock: updatedTodayClock,
        todayTasks: updatedTodayClock?.tasks || []
      });
      io.emit('staff-work-updated', {
        staffId: staffObj._id,
        work: updatedTodayClock,
        tasks: updatedTodayClock?.tasks || []
      });
    } catch (err) {
      console.error('Error emitting socket event:', err);
    }

    try {
      cache.flushByPrefix('staff:');
      cache.del('staff:all');
    } catch (cacheErr) {
      console.error('Error flushing staff cache:', cacheErr);
    }

    res.status(200).json({
      success: true,
      message: 'Extra task added',
      data: updatedStaff
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

// Submit work report
exports.submitWorkReport = async (req, res) => {
  try {
    const staffId = req.params.id;

    const staff = await Staff.findById(staffId);
    if (!staff) {
      return res.status(404).json({ success: false, message: 'Staff not found' });
    }

    // Get today's tasks
    const now = new Date();
    const { start: todayStart, end: todayEnd } = getTodayRangeIST(now);

    const todayWork = staff.work?.find(w => w && w.date && isSameDayIST(w.date, now));

    if (!todayWork || !todayWork.tasks || todayWork.tasks.length === 0) {
      return res.status(400).json({ success: false, message: 'No tasks found for today' });
    }

    // Calculate progress percentage
    const completedTasks = todayWork.tasks.filter(t => t.completed).length;
    const progressPercentage = todayWork.tasks.length > 0
      ? Math.round((completedTasks / todayWork.tasks.length) * 100)
      : 0;

    // Check if report already exists for today
    const existingReport = await AssignedWorkReport.findOne({
      staffId: staffId,
      date: { $gte: todayStart, $lt: todayEnd }
    });

    let report;
    if (existingReport) {
      // Update existing report
      report = await AssignedWorkReport.findByIdAndUpdate(
        existingReport._id,
        {
          tasks: todayWork.tasks,
          progressPercentage: progressPercentage
        },
        { new: true }
      );
    } else {
      // Create new report
      report = new AssignedWorkReport({
        staffId: staffId,
        staffName: staff.name,
        date: todayStart,
        tasks: todayWork.tasks,
        progressPercentage: progressPercentage
      });
      await report.save();
    }

    res.status(200).json({
      success: true,
      message: 'Work report submitted successfully',
      data: report
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

// Get work reports
exports.getWorkReports = async (req, res) => {
  try {
    const { date, staffId } = req.query;

    let query = {};

    if (date) {
      // Calculate start and end of requested date in IST timezone (UTC+5:30)
      const { start: startOfDay, end: endOfDay } = getTodayRangeIST(date);
      query.date = { $gte: startOfDay, $lt: endOfDay };
    }

    if (staffId) {
      query.staffId = staffId;
    }

    const reports = await AssignedWorkReport.find(query)
      .sort({ date: -1 })
      .populate('staffId', 'name department employeeId');

    res.status(200).json({
      success: true,
      count: reports.length,
      data: reports
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

// Submit all reports
exports.submitAllReports = async (req, res) => {
  try {
    const now = new Date();
    const { start: todayStart, end: todayEnd } = getTodayRangeIST(now);

    const allStaff = await Staff.find({ isRemoved: { $ne: true } });
    const results = [];

    for (const staff of allStaff) {
      const todayWork = staff.work?.find(w => w && w.date && isSameDayIST(w.date, now));

      if (todayWork && todayWork.tasks && todayWork.tasks.length > 0) {
        const completedTasks = todayWork.tasks.filter(t => t.completed).length;
        const progressPercentage = todayWork.tasks.length > 0
          ? Math.round((completedTasks / todayWork.tasks.length) * 100)
          : 0;

        // Check if report already exists
        const existingReport = await AssignedWorkReport.findOne({
          staffId: staff._id,
          date: { $gte: todayStart, $lt: todayEnd }
        });

        if (existingReport) {
          // Update existing report
          await AssignedWorkReport.findByIdAndUpdate(
            existingReport._id,
            {
              tasks: todayWork.tasks,
              progressPercentage: progressPercentage
            }
          );
          results.push({ staffId: staff._id, staffName: staff.name, status: 'updated' });
        } else {
          // Create new report
          const report = new AssignedWorkReport({
            staffId: staff._id,
            staffName: staff.name,
            date: todayStart,
            tasks: todayWork.tasks,
            progressPercentage: progressPercentage
          });
          await report.save();
          results.push({ staffId: staff._id, staffName: staff.name, status: 'created' });
        }
      }
    }

    res.status(200).json({
      success: true,
      message: `Successfully processed ${results.length} reports`,
      data: results
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

// Update attendance manually (Admin feature)
exports.updateAttendance = async (req, res) => {
  try {
    const { status, date } = req.body; // status: 'Present', 'Absent', 'Half-Day', 'On Leave', etc.
    const staffId = req.params.id;

    const recordDate = date ? new Date(date) : new Date();
    const startOfDay = new Date(recordDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(recordDate);
    endOfDay.setHours(23, 59, 59, 999);

    // Remove existing attendance for this day if any
    await Staff.findByIdAndUpdate(staffId, {
      $pull: { attendance: { date: { $gte: startOfDay, $lte: endOfDay } } }
    });

    const updateDoc = {
      $push: { attendance: { date: recordDate, status } }
    };

    // If updating today's attendance, also update current staff status
    const today = new Date();
    if (recordDate.toDateString() === today.toDateString()) {
      updateDoc.status = status;
    }

    const staff = await Staff.findByIdAndUpdate(staffId, updateDoc, { new: true });
    cache.del('staff:all');

    res.status(200).json({
      success: true,
      message: 'Attendance updated successfully',
      data: staff
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// Add Advance Payment for staff
exports.addAdvance = async (req, res) => {
  try {
    const staffId = req.params.id;
    const { amount, date, reason, mode, method, utrNumber, notes } = req.body;

    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Please provide a valid advance amount greater than 0.' });
    }

    const staff = await Staff.findById(staffId);
    if (!staff) {
      return res.status(404).json({ success: false, message: 'Staff member not found.' });
    }

    const newAdvance = {
      amount: numAmount,
      date: date ? new Date(date) : new Date(),
      reason: reason || 'Advance Salary / Payment',
      mode: mode || 'online',
      method: method || (mode === 'cash' ? 'cash' : 'phonepe'),
      utrNumber: utrNumber || '',
      status: 'Pending',
      settledInMonth: null,
      settledAmount: 0,
      settledAt: null,
      notes: notes || '',
      createdAt: new Date()
    };

    if (!staff.advances) staff.advances = [];
    staff.advances.push(newAdvance);
    await staff.save();

    // Create a transaction record for this advance payout
    try {
      await Transaction.create({
        type: 'advance_payment',
        name: staff.name,
        amount: numAmount,
        date: newAdvance.date,
        mode: newAdvance.mode,
        method: newAdvance.method === 'other' ? (newAdvance.mode === 'cash' ? 'cash' : 'bank_transfer') : newAdvance.method,
        utrNumber: newAdvance.utrNumber,
        referenceId: staff._id,
        referenceModel: 'Staff',
        description: `Advance payment to ${staff.name} (${staff.employeeId}) - ${reason || 'Advance pay'}`
      });
    } catch (txErr) {
      console.error('Error recording transaction for staff advance:', txErr);
    }

    cache.flushByPrefix('staff:');
    cache.flushByPrefix('transactions');
    cache.flushByPrefix('dashboard:');

    res.status(201).json({
      success: true,
      message: 'Advance payment recorded successfully',
      data: staff
    });
  } catch (error) {
    console.error('Error adding staff advance:', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

// Delete an advance payment (if entered by mistake)
exports.deleteAdvance = async (req, res) => {
  try {
    const { id: staffId, advanceId } = req.params;

    const staff = await Staff.findById(staffId);
    if (!staff) {
      return res.status(404).json({ success: false, message: 'Staff not found' });
    }

    const advIndex = (staff.advances || []).findIndex(a => a._id.toString() === advanceId);
    if (advIndex === -1) {
      return res.status(404).json({ success: false, message: 'Advance record not found' });
    }

    const advanceToDelete = staff.advances[advIndex];
    staff.advances.splice(advIndex, 1);
    await staff.save();

    // Delete associated advance transaction if found
    try {
      await Transaction.deleteMany({
        referenceId: staff._id,
        type: 'advance_payment',
        amount: advanceToDelete.amount
      });
    } catch (txErr) {
      console.warn('Could not remove advance transaction:', txErr);
    }

    cache.flushByPrefix('staff:');
    cache.flushByPrefix('transactions');
    cache.flushByPrefix('dashboard:');

    res.status(200).json({
      success: true,
      message: 'Advance record deleted successfully',
      data: staff
    });
  } catch (error) {
    console.error('Error deleting advance:', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

// Update advance details (e.g. status or notes)
exports.updateAdvance = async (req, res) => {
  try {
    const { id: staffId, advanceId } = req.params;
    const { status, notes, reason } = req.body;

    const staff = await Staff.findById(staffId);
    if (!staff) {
      return res.status(404).json({ success: false, message: 'Staff not found' });
    }

    const advance = (staff.advances || []).find(a => a._id.toString() === advanceId);
    if (!advance) {
      return res.status(404).json({ success: false, message: 'Advance record not found' });
    }

    if (status) advance.status = status;
    if (notes !== undefined) advance.notes = notes;
    if (reason !== undefined) advance.reason = reason;

    await staff.save();
    cache.flushByPrefix('staff:');

    res.status(200).json({
      success: true,
      message: 'Advance updated successfully',
      data: staff
    });
  } catch (error) {
    console.error('Error updating advance:', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

// Clear salary status and save to history with advance deduction support
exports.clearSalary = async (req, res) => {
  try {
    const {
      month,
      baseSalary,
      earnedSalary,
      advanceDeduction = 0,
      payoutSalary,
      totalLeaves,
      totalHalfDays,
      casualLeaveUsed,
      mode,
      method,
      utrNumber
    } = req.body;

    const staff = await Staff.findById(req.params.id);
    if (!staff) {
      return res.status(404).json({
        success: false,
        message: 'Staff not found'
      });
    }

    const numAdvanceDeduction = Math.max(0, Number(advanceDeduction) || 0);
    const grossEarned = Number(earnedSalary !== undefined ? earnedSalary : (payoutSalary ?? baseSalary)) || 0;
    const finalPayout = Math.max(0, Number(payoutSalary !== undefined ? payoutSalary : (grossEarned - numAdvanceDeduction)) || 0);

    // If advance deduction was applied, settle pending advances up to numAdvanceDeduction
    let remainingToSettle = numAdvanceDeduction;
    if (staff.advances && staff.advances.length > 0 && remainingToSettle > 0) {
      for (const adv of staff.advances) {
        if (remainingToSettle <= 0) break;
        if (adv.status !== 'Settled') {
          const unpaidOnThisAdv = (adv.amount || 0) - (adv.settledAmount || 0);
          if (unpaidOnThisAdv > 0) {
            const settleFromThis = Math.min(unpaidOnThisAdv, remainingToSettle);
            adv.settledAmount = (adv.settledAmount || 0) + settleFromThis;
            adv.settledInMonth = month;
            adv.settledAt = new Date();
            if (adv.settledAmount >= adv.amount) {
              adv.status = 'Settled';
            } else {
              adv.status = 'Pending';
            }
            remainingToSettle -= settleFromThis;
          }
        }
      }
    }

    // Calculate total remaining advance balance after this settlement
    const activeAdvanceBalance = (staff.advances || []).reduce((sum, a) => {
      if (a.status === 'Settled') return sum;
      return sum + Math.max(0, (a.amount || 0) - (a.settledAmount || 0));
    }, 0);

    // Update staff salary history & status
    staff.salaryStatus = 'Paid';
    if (!staff.salaryHistory) staff.salaryHistory = [];

    // Remove any existing entry for this month if re-clearing
    const cleanMonth = (month || '').replace(/\s*\(Current\)/i, '').trim();
    staff.salaryHistory = staff.salaryHistory.filter(h => {
      const hClean = (h.month || '').replace(/\s*\(Current\)/i, '').trim();
      return hClean !== cleanMonth;
    });

    staff.salaryHistory.push({
      month,
      baseSalary: Number(baseSalary) || staff.monthlySalary,
      earnedSalary: grossEarned,
      advanceDeduction: numAdvanceDeduction,
      payoutSalary: finalPayout,
      advanceBalanceRemaining: activeAdvanceBalance,
      totalLeaves,
      totalHalfDays,
      casualLeavesUsed: typeof casualLeaveUsed === 'number' ? casualLeaveUsed : (casualLeaveUsed === 'Yes' || casualLeaveUsed === true ? 1 : 0),
      paidAt: new Date(),
      mode,
      method: method === 'cash' ? 'cash' : (method || 'phonepe'),
      utrNumber
    });

    await staff.save();

    // Create transaction record for salary payout
    try {
      await Transaction.create({
        type: 'salary',
        name: staff.name,
        amount: finalPayout,
        date: new Date(),
        mode,
        method: method === 'cash' ? 'cash' : (method || 'phonepe'),
        utrNumber,
        referenceId: staff._id,
        referenceModel: 'Staff',
        description: `Salary payment for ${month}${numAdvanceDeduction > 0 ? ` (after ₹${numAdvanceDeduction} advance deduction)` : ''}`
      });
    } catch (txErr) {
      console.error('Error creating salary transaction:', txErr);
    }

    cache.flushByPrefix('staff:');
    cache.flushByPrefix('transactions');
    cache.flushByPrefix('dashboard:');

    res.status(200).json({
      success: true,
      message: 'Salary cleared, history saved, and transaction recorded successfully',
      data: staff
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// Revert salary payment for a specific month
exports.revertSalary = async (req, res) => {
  try {
    const { month } = req.body;
    const staffId = req.params.id;

    const staff = await Staff.findById(staffId);
    if (!staff) {
      return res.status(404).json({ success: false, message: 'Staff not found' });
    }

    const cleanTargetMonth = month ? month.replace(/\s*\(Current\)/i, '').trim() : '';

    // If any advances were settled in this month, revert them to Pending
    if (staff.advances && staff.advances.length > 0) {
      staff.advances.forEach(adv => {
        const advMonthClean = (adv.settledInMonth || '').replace(/\s*\(Current\)/i, '').trim();
        if (advMonthClean === cleanTargetMonth) {
          adv.status = 'Pending';
          adv.settledAmount = 0;
          adv.settledInMonth = null;
          adv.settledAt = null;
        }
      });
    }

    // Remove the salary history record matching target month
    const updatedSalaryHistory = (staff.salaryHistory || []).filter(h => {
      const hClean = h.month ? h.month.replace(/\s*\(Current\)/i, '').trim() : '';
      return hClean !== cleanTargetMonth;
    });

    staff.salaryHistory = updatedSalaryHistory;
    staff.salaryStatus = 'Pending';

    await staff.save();

    // Delete associated salary transaction for this month if found
    try {
      await Transaction.deleteMany({
        referenceId: staff._id,
        type: 'salary',
        description: { $regex: cleanTargetMonth, $options: 'i' }
      });
    } catch (txErr) {
      console.error('Error deleting transaction for reverted salary:', txErr);
    }

    cache.flushByPrefix('staff:');
    cache.flushByPrefix('transactions');
    cache.flushByPrefix('dashboard:');

    res.status(200).json({
      success: true,
      message: `Salary for ${month} reverted successfully`,
      data: staff
    });
  } catch (error) {
    console.error('Error reverting salary:', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

// Update Satisfaction Level for staff
exports.updateSatisfactionLevel = async (req, res) => {
  try {
    const { satisfactionLevel, employeeId } = req.body;
    const allowedEmployeeIds = ['RW-9752', 'RW-1702'];

    if (employeeId && !allowedEmployeeIds.includes(employeeId)) {
      return res.status(403).json({
        success: false,
        message: 'Access Denied: Only employees with Employee ID RW-9752 or RW-1702 can mark satisfaction levels.'
      });
    }

    const staff = await Staff.findById(req.params.id);
    if (!staff) {
      return res.status(404).json({ success: false, message: 'Staff not found' });
    }

    const todayStr = new Date().toISOString().split('T')[0];
    const updatedHistory = (staff.satisfactionHistory || []).filter(h => h.date !== todayStr);
    updatedHistory.push({
      date: todayStr,
      level: satisfactionLevel,
      markedBy: employeeId || 'Admin'
    });

    staff.todaySatisfaction = satisfactionLevel;
    staff.satisfactionHistory = updatedHistory;

    await staff.save();

    res.status(200).json({
      success: true,
      message: 'Satisfaction level updated successfully',
      data: staff
    });
  } catch (error) {
    console.error('Error updating satisfaction level:', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

// Update Today's Comment for staff
exports.updateTodayComment = async (req, res) => {
  try {
    const { comment, employeeId } = req.body;
    const allowedEmployeeIds = ['RW-9752', 'RW-1702'];

    if (employeeId && !allowedEmployeeIds.includes(employeeId)) {
      return res.status(403).json({
        success: false,
        message: 'Access Denied: Only employees with Employee ID RW-9752 or RW-1702 can add comments.'
      });
    }

    const staff = await Staff.findById(req.params.id);
    if (!staff) {
      return res.status(404).json({ success: false, message: 'Staff not found' });
    }

    const todayStr = new Date().toISOString().split('T')[0];
    const updatedCommentHistory = (staff.commentHistory || []).filter(c => c.date !== todayStr);
    if (comment && comment.trim()) {
      updatedCommentHistory.push({
        date: todayStr,
        comment: comment.trim(),
        markedBy: employeeId || 'Management'
      });
    }

    staff.todayComment = comment || '';
    staff.commentUpdatedBy = employeeId || 'Management';
    staff.commentHistory = updatedCommentHistory;

    await staff.save();

    res.status(200).json({
      success: true,
      message: 'Comment updated successfully',
      data: staff
    });
  } catch (error) {
    console.error('Error updating comment:', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

// Mark leave for staff (single or range)
exports.markLeave = async (req, res) => {
  try {
    const { staffIds, startDate, endDate, type = 'Casual' } = req.body;

    if (!staffIds || !Array.isArray(staffIds) || staffIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Staff IDs are required'
      });
    }

    if (!startDate) {
      return res.status(400).json({
        success: false,
        message: 'Start date is required'
      });
    }

    let datesToMark = [];
    const start = new Date(startDate);
    const end = endDate ? new Date(endDate) : start;

    // Generate all dates in range
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const currentDate = new Date(d);
      datesToMark.push(new Date(currentDate));
    }

    // Process each staff
    const results = [];

    for (const staffId of staffIds) {
      const staff = await Staff.findById(staffId);
      if (!staff) {
        continue;
      }

      for (const date of datesToMark) {
        const startOfDay = new Date(date);
        startOfDay.setHours(0, 0, 0, 0);
        const endOfDay = new Date(date);
        endOfDay.setHours(23, 59, 59, 999);

        // Check if leave already exists
        const existingLeave = staff.leaves.find(l => {
          const leaveDate = new Date(l.date);
          return leaveDate >= startOfDay && leaveDate <= endOfDay;
        });

        if (!existingLeave) {
          // Add leave
          await Staff.findByIdAndUpdate(staffId, {
            $push: { leaves: { date, type } },
            $inc: { totalCasualLeaves: type === 'Casual' ? 1 : 0 }
          });

          // Remove any existing attendance for this day
          await Staff.findByIdAndUpdate(staffId, {
            $pull: { attendance: { date: { $gte: startOfDay, $lte: endOfDay } } }
          });

          // Add attendance as On Leave
          await Staff.findByIdAndUpdate(staffId, {
            $push: { attendance: { date, status: 'On Leave' } },
            status: 'On Leave'
          });
        }
      }

      const updatedStaff = await Staff.findById(staffId);
      results.push(updatedStaff);
    }

    res.status(200).json({
      success: true,
      message: 'Leave marked successfully',
      data: results
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// Get all staff leaves
exports.getStaffLeaves = async (req, res) => {
  try {
    const staff = await Staff.find({ isRemoved: { $ne: true } }, 'name employeeId leaves totalCasualLeaves');
    res.status(200).json({
      success: true,
      count: staff.length,
      data: staff
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// Upload document for staff
exports.uploadDocument = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded' });
    }

    const staff = await Staff.findById(req.params.id);
    if (!staff) {
      // Clean up local file even on error
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(404).json({ success: false, message: 'Staff not found' });
    }

    // Get document name from request or use original filename
    const documentName = req.body.name || req.file.originalname;

    // Upload to Cloudinary
    const result = await cloudinary.uploader.upload(req.file.path, {
      folder: 'documents',
      resource_type: 'auto'
    });
    const documentPath = result.secure_url;

    // Clean up local temp file
    try {
      if (fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
    } catch (unlinkError) {
      console.error(`Failed to delete local temp file ${req.file.path}:`, unlinkError);
    }

    // Add document to staff
    staff.documents.push({
      name: documentName,
      path: documentPath
    });

    const updatedStaff = await staff.save();
    res.status(200).json({ success: true, data: updatedStaff });
  } catch (error) {
    if (req.file && fs.existsSync(req.file.path)) {
      try {
        fs.unlinkSync(req.file.path);
      } catch (err) {}
    }
    res.status(500).json({ success: false, message: error.message });
  }
};

// Delete document from staff
exports.deleteDocument = async (req, res) => {
  try {
    const staff = await Staff.findById(req.params.id);
    if (!staff) {
      return res.status(404).json({ success: false, message: 'Staff not found' });
    }

    // Remove document from staff's documents array
    staff.documents = staff.documents.filter(doc => doc._id.toString() !== req.params.docId);

    const updatedStaff = await staff.save();
    res.status(200).json({ success: true, data: updatedStaff });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get staff members who report to the logged in user
exports.getMyReportees = async (req, res) => {
  try {
    const managerId = req.user.employeeId;
    if (!managerId) {
      return res.status(400).json({ success: false, message: 'Manager employee ID not found' });
    }

    const reportees = await Staff.find({ reportingPerson: managerId, isRemoved: { $ne: true } })
      .select('name employeeId department role jobType status clock work attendance todaySatisfaction todayComment commentUpdatedBy profilePic');

    const now = new Date();

    const reporteesData = reportees.map(staff => {
      const todayWorkRecord = staff.work?.find(w =>
        w && w.date && isSameDayIST(w.date, now)
      );

      const todayClockRecord = staff.clock?.find(c =>
        c && c.date && isSameDayIST(c.date, now)
      );

      return {
        id: staff._id,
        name: staff.name,
        employeeId: staff.employeeId,
        department: staff.department,
        role: staff.role,
        jobType: staff.jobType,
        profilePic: staff.profilePic || '',
        status: staff.status,
        todaySatisfaction: staff.todaySatisfaction || 'none',
        todayComment: staff.todayComment || '',
        commentUpdatedBy: staff.commentUpdatedBy || '',
        todayTasks: todayWorkRecord ? todayWorkRecord.tasks : [],
        todayClock: todayClockRecord || null
      };
    });

    res.status(200).json({
      success: true,
      count: reporteesData.length,
      data: reporteesData
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// Update profile picture for staff
exports.updateProfilePic = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No image uploaded' });
    }

    const staff = await Staff.findById(req.params.id);
    if (!staff) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(404).json({ success: false, message: 'Staff not found' });
    }

    let profilePicUrl;
    try {
      // Upload to Cloudinary if configured
      const result = await cloudinary.uploader.upload(req.file.path, {
        folder: 'profile_pics',
        resource_type: 'auto'
      });
      profilePicUrl = result.secure_url;
      if (fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
    } catch (cloudErr) {
      console.warn('Cloudinary upload error, falling back to local file URL:', cloudErr.message);
      profilePicUrl = `/uploads/${req.file.filename}`;
    }

    // Set the profile picture path
    staff.profilePic = profilePicUrl;

    const updatedStaff = await staff.save();
    res.status(200).json({ success: true, data: updatedStaff });
  } catch (error) {
    if (req.file && fs.existsSync(req.file.path)) {
      try {
        fs.unlinkSync(req.file.path);
      } catch (err) {}
    }
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get current global salary lock status
exports.getSalaryLockStatus = async (req, res) => {
  try {
    const isLocked = await isStaffSalaryLocked();
    res.status(200).json({
      success: true,
      isSalaryLocked: isLocked
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Toggle or explicitly set global salary & payout lock for all staff (Admin 1-Click action)
exports.toggleSalaryLock = async (req, res) => {
  try {
    const current = await isStaffSalaryLocked();
    const newStatus = typeof req.body.locked === 'boolean' ? req.body.locked : !current;

    await GlobalSetting.findOneAndUpdate(
      { key: 'isSalaryLocked' },
      { key: 'isSalaryLocked', value: newStatus, updatedBy: req.user?.email || 'admin' },
      { upsert: true, new: true }
    );

    // Update all staff documents in parallel
    await Staff.updateMany({}, { $set: { isSalaryLocked: newStatus } });

    // Invalidate cached staff responses
    try {
      if (cache && typeof cache.clearPattern === 'function') {
        cache.clearPattern('staff:*');
      }
    } catch (e) {}

    // Broadcast real-time Socket.IO event to all connected staff panels and admin dashboards
    try {
      const io = socketUtil.getIO();
      if (io) {
        io.emit('salary-lock-updated', { isSalaryLocked: newStatus });
      }
    } catch (sockErr) {
      console.warn('Socket emit error for salary-lock-updated:', sockErr.message);
    }

    res.status(200).json({
      success: true,
      message: `Staff monthly salary and payout visibility ${newStatus ? 'locked' : 'unlocked'} for all staff`,
      isSalaryLocked: newStatus
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
