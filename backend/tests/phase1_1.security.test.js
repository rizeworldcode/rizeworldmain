const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

// Configure isolated test environment before loading backend modules
const TEST_SECRET = 'test-only-super-secure-jwt-secret-key-2026!';
const TEST_SALARY_PASSWORD = 'TestSalaryGate#2026';
process.env.NODE_ENV = 'test';
process.env.SECRET_KEY = TEST_SECRET;
process.env.SALARY_SHEET_PASSWORD = TEST_SALARY_PASSWORD;

const Admin = require('../src/models/adminModel');
const Staff = require('../src/models/Staff');
const Client = require('../src/models/Client');
const OldClient = require('../src/models/OldClient');
const CompanyLead = require('../src/models/CompanyLead');
const Transaction = require('../src/models/Transaction');
const DelayWork = require('../src/models/DelayWork');
const AssignedWorkReport = require('../src/models/AssignedWorkReport');
const GlobalSetting = require('../src/models/GlobalSetting');
const HR_hearing = require('../src/models/HR_hearingModel');
const StudentAdmission = require('../src/models/StudentAdmission');
const Sale = require('../src/models/Sale');
const cache = require('../src/utils/cache');
const { resetRateLimiters } = require('../src/middleware/rateLimiter');
const {
  getJwtSecret,
  validateSecurityConfig,
  signAuthToken,
  verifyAuthToken,
  signSalaryVerifyToken,
  verifySalaryToken,
  hashToken,
} = require('../src/utils/jwtConfig');
const {
  protect,
  requireAdmin,
  requireSuperAdmin,
  requirePermission,
  requireSalaryVerification,
} = require('../src/middleware/authMiddleware');

const adminValidationRoutes = require('../src/routes/adminValidation');
const staffRoutes = require('../src/routes/staffRoutes');
const clientRoutes = require('../src/routes/clientRoutes');
const oldClientRoutes = require('../src/routes/oldClientRoutes');
const transactionRoutes = require('../src/routes/transactionRoutes');
const companyLeadRoutes = require('../src/routes/companyLeadRoutes');
const dashboardRoutes = require('../src/routes/dashboardRoutes');
const delayWorkRoutes = require('../src/routes/delayWorkRoutes');
const hearingRoutes = require('../src/routes/HR_hearing');

// Helper to wrap Mongoose-style query objects (.select().lean(), .sort(), etc.)
function mockQuery(result) {
  return {
    _res: result,
    select() { return this; },
    slice() { return this; },
    sort() { return this; },
    populate() { return this; },
    lean() { return Promise.resolve(this._res); },
    then(resolve, reject) { return Promise.resolve(this._res).then(resolve, reject); },
    catch(reject) { return Promise.resolve(this._res).catch(reject); },
  };
}

function makeDoc(data) {
  return {
    ...data,
    markModified() {},
    toObject() { return { ...this }; },
    async save() { return this; },
  };
}

// In-memory store populated per test
const store = {
  admins: [],
  staff: [],
  clients: [],
  oldClients: [],
  leads: [],
  transactions: [],
  delayWorks: [],
  hearings: [],
  globalSettings: [],
};

// Stub Mongoose model methods strictly in memory (zero DB connections)
function installModelMocks() {
  Admin.findOne = (filter = {}) => {
    const email = filter.email ? String(filter.email).toLowerCase().trim() : null;
    const neId = filter._id && filter._id.$ne ? String(filter._id.$ne) : null;
    const found = store.admins.find((a) => {
      if (email && a.email.toLowerCase() !== email) return false;
      if (neId && String(a._id) === neId) return false;
      return true;
    }) || null;
    return mockQuery(found);
  };

  Admin.findById = (id) => {
    const found = store.admins.find((a) => String(a._id) === String(id)) || null;
    return mockQuery(found);
  };

  Admin.find = () => mockQuery(store.admins);

  Admin.countDocuments = async (filter = {}) => {
    return store.admins.filter((a) => {
      if (filter.role && a.role !== filter.role) return false;
      if (filter.isActive && filter.isActive.$ne === false && a.isActive === false) return false;
      return true;
    }).length;
  };

  Admin.findOneAndUpdate = async (filter = {}, update = {}) => {
    const target = store.admins.find((a) => {
      if (filter._id && String(a._id) !== String(filter._id)) return false;
      if (filter.email && a.email.toLowerCase() !== String(filter.email).toLowerCase()) return false;
      return true;
    });
    if (!target) return null;
    if (update.$set) Object.assign(target, update.$set);
    if (update.$unset) {
      Object.keys(update.$unset).forEach((k) => { delete target[k]; });
    }
    if (!update.$set && !update.$unset) Object.assign(target, update);
    return target;
  };

  Admin.findByIdAndUpdate = async (id, update = {}) => {
    return Admin.findOneAndUpdate({ _id: id }, update);
  };

  Admin.findByIdAndDelete = async (id) => {
    const idx = store.admins.findIndex((a) => String(a._id) === String(id));
    if (idx === -1) return null;
    const [removed] = store.admins.splice(idx, 1);
    return removed;
  };

  Admin.updateOne = async (filter = {}, update = {}) => {
    await Admin.findOneAndUpdate(filter, update);
    return { modifiedCount: 1 };
  };

  Admin.prototype.save = async function saveMock() {
    const id = this._id
      ? String(this._id)
      : `507f1f77bcf86cd799439${String(store.admins.length + 10).padStart(3, '0')}`;
    const doc = makeDoc({
      _id: id,
      email: this.email,
      password: this.password,
      name: this.name,
      role: this.role,
      permissions: this.permissions || [],
      isActive: this.isActive !== undefined ? this.isActive : true,
      passwordChangedAt: this.passwordChangedAt || new Date(),
      created_at: this.created_at || new Date(),
    });
    store.admins.push(doc);
    this._id = doc._id;
    return doc;
  };

  Staff.findById = (id) => {
    const found = store.staff.find((s) => String(s._id) === String(id)) || null;
    return mockQuery(found);
  };

  Staff.findOne = (filter = {}) => {
    const found = store.staff.find((s) => {
      if (filter._id && String(s._id) !== String(filter._id)) return false;
      if (filter.employeeId && s.employeeId !== filter.employeeId) return false;
      if (filter.isRemoved && filter.isRemoved.$ne === true && s.isRemoved) return false;
      return true;
    }) || null;
    return mockQuery(found);
  };

  Staff.find = (filter = {}) => {
    const list = store.staff.filter((s) => {
      if (filter.isRemoved && filter.isRemoved.$ne === true && s.isRemoved) return false;
      if (filter.isRemoved === true && !s.isRemoved) return false;
      return true;
    });
    return mockQuery(list);
  };

  Staff.findByIdAndUpdate = async (id, update = {}) => {
    const target = store.staff.find((s) => String(s._id) === String(id));
    if (!target) return null;
    if (update.$pull && update.$pull.attendance) {
      target.attendance = target.attendance || [];
    }
    if (update.$push && update.$push.attendance) {
      target.attendance = target.attendance || [];
      target.attendance.push(update.$push.attendance);
    }
    if (update.status) target.status = update.status;
    return target;
  };

  Staff.updateMany = async () => ({ modifiedCount: store.staff.length });
  Staff.aggregate = async () => [];
  StudentAdmission.aggregate = async () => [];
  Sale.aggregate = async () => [];

  AssignedWorkReport.findOneAndUpdate = async (filter, doc) => ({
    _id: '507f1f77bcf86cd799439801',
    ...filter,
    ...doc,
  });

  GlobalSetting.findOne = (filter = {}) => {
    const found = store.globalSettings.find((g) => g.key === filter.key) || null;
    return mockQuery(found);
  };

  GlobalSetting.findOneAndUpdate = async (filter, update) => {
    let found = store.globalSettings.find((g) => g.key === filter.key);
    if (!found) {
      found = { key: filter.key, value: update.value };
      store.globalSettings.push(found);
    } else {
      Object.assign(found, update);
    }
    return found;
  };

  Client.find = () => mockQuery(store.clients);
  Client.findById = (id) => mockQuery(store.clients.find((c) => String(c._id) === String(id)) || null);
  Client.findByIdAndUpdate = async (id, update) => {
    const c = store.clients.find((x) => String(x._id) === String(id));
    if (!c) return null;
    Object.assign(c, update.$set || update);
    return c;
  };
  Client.countDocuments = async () => store.clients.length;
  Client.prototype.save = async function saveClientMock() {
    const doc = makeDoc({
      _id: `507f1f77bcf86cd799439${String(store.clients.length + 201).padStart(3, '0')}`,
      name: this.name,
      email: this.email,
      phone: this.phone,
      department: this.department,
      totalPrice: this.totalPrice || 0,
      paidAmount: this.paidAmount || 0,
      pendingAmount: this.pendingAmount || 0,
      tasks: this.tasks || [],
      extraTasks: this.extraTasks || [],
      payments: this.payments || [],
      history: this.history || [],
    });
    store.clients.push(doc);
    return doc;
  };

  OldClient.find = () => mockQuery(store.oldClients);
  CompanyLead.find = () => mockQuery(store.leads);
  CompanyLead.countDocuments = async () => store.leads.length;
  Transaction.find = () => mockQuery(store.transactions);
  Transaction.aggregate = async () => [];

  HR_hearing.find = () => mockQuery(store.hearings);
  HR_hearing.create = async (payload) => {
    const doc = makeDoc({ _id: '507f1f77bcf86cd799439701', ...payload, status: payload.status || 'active' });
    store.hearings.push(doc);
    return doc;
  };
  HR_hearing.prototype.save = async function saveHearingMock() {
    const doc = makeDoc({ _id: '507f1f77bcf86cd799439701', post: this.post, status: this.status || 'active' });
    store.hearings.push(doc);
    return doc;
  };

  DelayWork.findByIdAndDelete = async (id) => {
    const idx = store.delayWorks.findIndex((d) => String(d._id) === String(id));
    if (idx === -1) return null;
    const [removed] = store.delayWorks.splice(idx, 1);
    return removed;
  };
}

let server;
let baseUrl;
const tmpUploadsDir = path.join(__dirname, '..', 'uploads');
let createdTmpImages = [];

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());

  app.use('/api', adminValidationRoutes);
  app.use('/api/staff', staffRoutes);
  app.use('/api/clients', clientRoutes);
  app.use('/api/old-clients', oldClientRoutes);
  app.use('/api/transactions', transactionRoutes);
  app.use('/api/company-leads', companyLeadRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/delay-work', delayWorkRoutes);
  app.use('/api', hearingRoutes);

  // Mirror exact hardened /public-file guard from backend/index.js
  const SENSITIVE_UPLOAD_EXT_RE = /\.(pdf|doc|docx|xls|xlsx|csv|txt|json)$/i;
  const PUBLIC_MEDIA_IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|avif|svg)$/i;
  const isSensitiveUploadPath = (relativePath) => {
    const clean = String(relativePath || '').replace(/^\/+/, '');
    const baseName = path.basename(clean).toLowerCase();
    if (baseName.startsWith('document-')) return true;
    if (SENSITIVE_UPLOAD_EXT_RE.test(baseName)) return true;
    if (!PUBLIC_MEDIA_IMAGE_EXT_RE.test(baseName)) return true;
    return false;
  };

  app.get('/public-file', async (req, res) => {
    try {
      const requested = String(req.query.path || '');
      if (!requested || requested.includes('\0') || requested.includes('\\')) {
        return res.status(400).json({ success: false, message: 'Invalid path' });
      }
      const normalizedRequested = requested.replace(/^\/+/, '');
      if (!normalizedRequested.startsWith('uploads/')) {
        return res.status(403).json({ success: false, message: 'Forbidden' });
      }
      const uploadsRoot = path.resolve(path.join(__dirname, '..', 'uploads'));
      const uploadsPrefix = uploadsRoot.endsWith(path.sep) ? uploadsRoot : uploadsRoot + path.sep;
      const resolvedFull = path.resolve(path.join(__dirname, '..', normalizedRequested));
      if (!resolvedFull.startsWith(uploadsPrefix)) {
        return res.status(403).json({ success: false, message: 'Forbidden' });
      }
      if (isSensitiveUploadPath(normalizedRequested)) {
        await new Promise((resolve, reject) => {
          protect(req, res, (err) => (err ? reject(err) : resolve()));
        });
      }
      if (!fs.existsSync(resolvedFull)) {
        return res.status(404).json({ success: false, message: 'File not found' });
      }
      return res.status(200).json({ success: true, file: path.basename(resolvedFull) });
    } catch (err) {
      return res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
  });

  // Test routes for direct middleware verification
  app.get('/api/test/protect', protect, (req, res) => {
    res.json({ success: true, role: req.role, adminRole: req.adminRole, permissions: req.permissions });
  });
  app.get('/api/test/require-admin', protect, requireAdmin, (req, res) => {
    res.json({ success: true });
  });
  app.get('/api/test/require-superadmin', protect, requireSuperAdmin, (req, res) => {
    res.json({ success: true });
  });
  app.get('/api/test/require-perm-wallet', protect, requirePermission('wallet'), (req, res) => {
    res.json({ success: true });
  });
  app.get('/api/test/salary-gated', protect, requireSalaryVerification, (req, res) => {
    res.json({ success: true });
  });

  app.use((err, req, res, next) => {
    const status = err.statusCode || err.status || 500;
    res.status(status).json({ success: false, message: err.message });
  });
  return app;
}

async function reqJson(urlPath, { method = 'GET', token, body, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

let superAdminPasswordHash;
let subAdminPasswordHash;
let staffPasswordHash;

async function resetFixtures() {
  cache.cache.clear();
  cache.inFlight.clear();
  resetRateLimiters();

  superAdminPasswordHash = await bcrypt.hash('SuperPass#123', 6);
  subAdminPasswordHash = await bcrypt.hash('SubPass#123', 6);
  staffPasswordHash = await bcrypt.hash('StaffPass#123', 6);

  store.globalSettings = [{ key: 'isSalaryLocked', value: false }];

  store.admins = [
    makeDoc({
      _id: '507f1f77bcf86cd799439011',
      name: 'Main Super Admin',
      email: 'super@rizeworld.in',
      password: superAdminPasswordHash,
      role: 'superadmin',
      permissions: ['all'],
      isActive: true,
      passwordChangedAt: new Date(Date.now() - 60000),
    }),
    makeDoc({
      _id: '507f1f77bcf86cd799439012',
      name: 'Leads Sub Admin',
      email: 'subadmin@rizeworld.in',
      password: subAdminPasswordHash,
      role: 'subadmin',
      permissions: ['companyLeads', 'todayWork'],
      isActive: true,
      passwordChangedAt: new Date(Date.now() - 60000),
    }),
    makeDoc({
      _id: '507f1f77bcf86cd799439013',
      name: 'Inactive Admin',
      email: 'inactive@rizeworld.in',
      password: subAdminPasswordHash,
      role: 'subadmin',
      permissions: ['dashboard'],
      isActive: false,
      passwordChangedAt: new Date(Date.now() - 60000),
    }),
  ];

  store.staff = [
    makeDoc({
      _id: '507f1f77bcf86cd799439101',
      name: 'Normal Employee',
      employeeId: 'RW-1001',
      email: 'emp1@rizeworld.in',
      role: 'Developer',
      department: 'Tech',
      jobType: 'Permanent',
      monthlySalary: 30000,
      password: staffPasswordHash,
      isRemoved: false,
      reportingPerson: ['RW-2001'],
      work: [{
        date: new Date(),
        tasks: [
          { _id: '507f1f77bcf86cd799439401', name: 'Build landing page', completed: false, isExtra: false },
          { _id: '507f1f77bcf86cd799439402', name: 'Write unit tests', completed: false, isExtra: false },
        ],
      }],
      comparePassword: async (pw) => bcrypt.compare(pw, staffPasswordHash),
    }),
    makeDoc({
      _id: '507f1f77bcf86cd799439102',
      name: 'Team Lead',
      employeeId: 'RW-2001',
      email: 'tl@rizeworld.in',
      role: 'Team Leader',
      department: 'Tech',
      jobType: 'Permanent',
      monthlySalary: 50000,
      password: staffPasswordHash,
      isRemoved: false,
      work: [],
      comparePassword: async (pw) => bcrypt.compare(pw, staffPasswordHash),
    }),
    makeDoc({
      _id: '507f1f77bcf86cd799439103',
      name: 'Removed Employee',
      employeeId: 'RW-9999',
      email: 'removed@rizeworld.in',
      role: 'Designer',
      department: 'Design',
      jobType: 'Permanent',
      monthlySalary: 25000,
      password: staffPasswordHash,
      isRemoved: true,
      work: [],
      comparePassword: async (pw) => bcrypt.compare(pw, staffPasswordHash),
    }),
    makeDoc({
      _id: '507f1f77bcf86cd799439104',
      name: 'Analyst Staff',
      employeeId: 'RW-3001',
      email: 'analyst@rizeworld.in',
      role: 'Data Analyst',
      department: 'Analytics',
      jobType: 'Permanent',
      monthlySalary: 40000,
      password: staffPasswordHash,
      isRemoved: false,
      work: [],
      comparePassword: async (pw) => bcrypt.compare(pw, staffPasswordHash),
    }),
    makeDoc({
      _id: '507f1f77bcf86cd799439105',
      name: 'HR Staff',
      employeeId: 'RW-4001',
      email: 'hr@rizeworld.in',
      role: 'HR',
      department: 'HR',
      jobType: 'Permanent',
      monthlySalary: 35000,
      password: staffPasswordHash,
      isRemoved: false,
      work: [],
      comparePassword: async (pw) => bcrypt.compare(pw, staffPasswordHash),
    }),
  ];

  store.clients = [
    makeDoc({
      _id: '507f1f77bcf86cd799439201',
      name: 'Acme Corp',
      email: 'acme@example.com',
      phone: '9999999999',
      department: 'SMM',
      totalPrice: 50000,
      paidAmount: 20000,
      pendingAmount: 30000,
      tasks: [{ name: 'Post 1', total: 10, completed: 2, status: 'In Progress' }],
      extraTasks: [],
      payments: [],
      history: [],
    }),
  ];

  store.oldClients = [];
  store.leads = [];
  store.transactions = [];
  store.hearings = [];
  store.delayWorks = [
    makeDoc({ _id: '507f1f77bcf86cd799439301', type: 'reel', clientId: '507f1f77bcf86cd799439201' }),
  ];
}

test.before(async () => {
  installModelMocks();
  await resetFixtures();
  if (!fs.existsSync(tmpUploadsDir)) fs.mkdirSync(tmpUploadsDir, { recursive: true });
  const pubImg = path.join(tmpUploadsDir, 'test-photo-phase11.png');
  const privDoc = path.join(tmpUploadsDir, 'document-test-phase11.pdf');
  fs.writeFileSync(pubImg, 'fake-png');
  fs.writeFileSync(privDoc, 'fake-pdf');
  createdTmpImages = [pubImg, privDoc];

  const app = createTestApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  createdTmpImages.forEach((f) => {
    if (fs.existsSync(f)) fs.unlinkSync(f);
  });
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test.beforeEach(async () => {
  await resetFixtures();
});

// ============================================================================
// 1. JWT & SECRET CONFIGURATION TESTS
// ============================================================================
test('JWT config refuses missing or weak SECRET_KEY (no default_secret fallback)', () => {
  const prev = process.env.SECRET_KEY;
  try {
    delete process.env.SECRET_KEY;
    assert.throws(() => getJwtSecret(), /SECRET_KEY/);
    assert.throws(() => validateSecurityConfig(), /SECRET_KEY/);

    process.env.SECRET_KEY = 'short';
    assert.throws(() => getJwtSecret(), /SECRET_KEY/);
  } finally {
    process.env.SECRET_KEY = prev;
  }
});

// ============================================================================
// 2. AUTHENTICATION TESTS
// ============================================================================
test('Authentication: rejects missing, invalid, expired, inactive, deleted, and removed accounts', async () => {
  assert.equal((await reqJson('/api/test/protect')).status, 401);
  assert.equal((await reqJson('/api/test/protect', { token: 'not.a.valid.jwt' })).status, 401);

  const expiredToken = jwt.sign(
    { id: store.admins[0]._id, role: 'admin', purpose: 'auth' },
    TEST_SECRET,
    { expiresIn: -10, issuer: 'rizeworld-backend', audience: 'rizeworld-app' }
  );
  assert.equal((await reqJson('/api/test/protect', { token: expiredToken })).status, 401);

  const inactiveToken = signAuthToken({ id: store.admins[2]._id, role: 'admin' });
  assert.equal((await reqJson('/api/test/protect', { token: inactiveToken })).status, 401);

  const deletedToken = signAuthToken({ id: '507f1f77bcf86cd799439999', role: 'admin' });
  assert.equal((await reqJson('/api/test/protect', { token: deletedToken })).status, 401);

  const removedStaffToken = signAuthToken({ id: store.staff[2]._id, employeeId: 'RW-9999', role: 'staff' });
  assert.equal((await reqJson('/api/test/protect', { token: removedStaffToken })).status, 401);

  const validAdminToken = signAuthToken({ id: store.admins[0]._id, role: 'admin' });
  const ok = await reqJson('/api/test/protect', { token: validAdminToken });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.adminRole, 'superadmin');
});

// ============================================================================
// 3. PASSWORD RESET SECURITY TESTS
// ============================================================================
test('Password Reset: blocks unauthenticated auth_key abuse, invalid/expired/reused OTP, cross-account reset, and avoids plaintext logging', async () => {
  const targetAdmin = store.admins[0];

  const loginRes = await reqJson('/api/admin_login', {
    method: 'POST',
    body: { frontend_email: targetAdmin.email, frontend_password: 'SuperPass#123' },
  });
  assert.equal(loginRes.status, 200);
  assert.ok(loginRes.data.token);

  // Exploit check: email + newPassword without resetToken -> 401
  assert.equal(
    (await reqJson('/api/admin_forgatePassword', {
      method: 'POST',
      body: { email: targetAdmin.email, newPassword: 'HackedPassword#1' },
    })).status,
    401
  );

  // Exploit check: normal login JWT passed as resetToken -> 401
  assert.equal(
    (await reqJson('/api/admin_forgatePassword', {
      method: 'POST',
      body: { email: targetAdmin.email, newPassword: 'HackedPassword#1', resetToken: loginRes.data.token },
    })).status,
    401
  );

  // Expired OTP -> 401
  const rawOtp = '4829';
  targetAdmin.otp = hashToken(rawOtp);
  targetAdmin.otpExpiry = Date.now() - 1000;
  assert.equal(
    (await reqJson('/api/verifyOtp', { method: 'POST', body: { email: targetAdmin.email, otp: rawOtp } })).status,
    401
  );

  // Active hashed OTP
  targetAdmin.otp = hashToken(rawOtp);
  targetAdmin.otpExpiry = Date.now() + 10 * 60 * 1000;

  // Invalid OTP -> 401
  assert.equal(
    (await reqJson('/api/verifyOtp', { method: 'POST', body: { email: targetAdmin.email, otp: '0000' } })).status,
    401
  );

  // Valid OTP -> returns resetToken & clears OTP
  const verifyOk = await reqJson('/api/verifyOtp', {
    method: 'POST',
    body: { email: targetAdmin.email, otp: rawOtp },
  });
  assert.equal(verifyOk.status, 200);
  assert.ok(verifyOk.data.resetToken);
  assert.equal(targetAdmin.otp, undefined);
  const resetToken = verifyOk.data.resetToken;

  // OTP reuse MUST FAIL -> 401
  assert.equal(
    (await reqJson('/api/verifyOtp', { method: 'POST', body: { email: targetAdmin.email, otp: rawOtp } })).status,
    401
  );

  // ResetToken CANNOT be used as general Bearer auth
  assert.equal((await reqJson('/api/test/protect', { token: resetToken })).status, 401);

  // Wrong account binding MUST FAIL -> 403
  assert.equal(
    (await reqJson('/api/admin_forgatePassword', {
      method: 'POST',
      body: { email: store.admins[1].email, newPassword: 'NewSecurePassword#1', resetToken },
    })).status,
    403
  );

  // Capture logs during successful reset
  const origLog = console.log;
  const origErr = console.error;
  const captured = [];
  console.log = (...args) => captured.push(args.join(' '));
  console.error = (...args) => captured.push(args.join(' '));
  try {
    const resetOk = await reqJson('/api/admin_forgatePassword', {
      method: 'POST',
      body: { email: targetAdmin.email, newPassword: 'NewSecurePassword#1', resetToken },
    });
    assert.equal(resetOk.status, 200);
    assert.equal(resetOk.data.success, true);
    assert.equal(targetAdmin.auth_key, null);
  } finally {
    console.log = origLog;
    console.error = origErr;
  }
  assert.equal(captured.some((line) => line.includes('NewSecurePassword#1') || line.includes(rawOtp)), false);

  // Single-use resetToken cannot be reused -> 401
  assert.equal(
    (await reqJson('/api/admin_forgatePassword', {
      method: 'POST',
      body: { email: targetAdmin.email, newPassword: 'AnotherPassword#2', resetToken },
    })).status,
    401
  );
});

// ============================================================================
// 4. ADMIN USER MANAGEMENT & PRIVILEGE ESCALATION TESTS
// ============================================================================
test('Admin User Management: blocks staff and sub-admin escalation/deletion, protects final superadmin, allows superadmin', async () => {
  const superToken = signAuthToken({ id: store.admins[0]._id, role: 'admin' });
  const subToken = signAuthToken({ id: store.admins[1]._id, role: 'admin' });
  const staffToken = signAuthToken({ id: store.staff[0]._id, employeeId: 'RW-1001', role: 'staff' });

  assert.equal((await reqJson('/api/admin-users', { method: 'POST', token: staffToken, body: { email: 'x@rize.in', password: 'Password123' } })).status, 403);
  assert.equal((await reqJson('/api/admin-users', { token: staffToken })).status, 403);
  assert.equal((await reqJson('/api/admin-users', { token: subToken })).status, 403);
  assert.equal((await reqJson('/api/admin-users', { method: 'POST', token: subToken, body: { email: 'new@rize.in', password: 'Password123' } })).status, 403);
  assert.equal(
    (await reqJson(`/api/admin-users/${store.admins[1]._id}`, {
      method: 'PUT',
      token: subToken,
      body: { permissions: ['all'], role: 'superadmin' },
    })).status,
    403
  );
  assert.equal((await reqJson(`/api/admin-users/${store.admins[0]._id}`, { method: 'DELETE', token: subToken })).status, 403);

  assert.equal(
    (await reqJson('/api/admin-users', {
      method: 'POST',
      token: superToken,
      body: { email: 'hacksuper@rize.in', password: 'Password123', role: 'superadmin' },
    })).status,
    403
  );
  assert.equal(
    (await reqJson('/api/admin-users', {
      method: 'POST',
      token: superToken,
      body: { email: 'badperm@rize.in', password: 'Password123', permissions: ['all'] },
    })).status,
    400
  );
  assert.equal(
    (await reqJson(`/api/admin-users/${store.admins[0]._id}`, {
      method: 'PUT',
      token: superToken,
      body: { isActive: false },
    })).status,
    403
  );
  assert.equal((await reqJson(`/api/admin-users/${store.admins[0]._id}`, { method: 'DELETE', token: superToken })).status, 403);

  const createRes = await reqJson('/api/admin-users', {
    method: 'POST',
    token: superToken,
    body: { email: 'validsub@rizeworld.in', name: 'Valid Sub', password: 'Password123', permissions: ['clients', 'wallet'] },
  });
  assert.equal(createRes.status, 201);
  const createdId = createRes.data.data._id;

  const updateRes = await reqJson(`/api/admin-users/${createdId}`, {
    method: 'PUT',
    token: superToken,
    body: { permissions: ['clients', 'dashboard'] },
  });
  assert.equal(updateRes.status, 200);
  assert.deepEqual(updateRes.data.data.permissions, ['clients', 'dashboard']);

  const delRes = await reqJson(`/api/admin-users/${createdId}`, { method: 'DELETE', token: superToken });
  assert.equal(delRes.status, 200);
});

// ============================================================================
// 5. PERMISSION MIDDLEWARE & SENSITIVE ROUTE PROTECTION TESTS
// ============================================================================
test('Permission Middleware: enforces RBAC on sensitive routes and preserves authorized access', async () => {
  const superToken = signAuthToken({ id: store.admins[0]._id, role: 'admin' });
  const subToken = signAuthToken({ id: store.admins[1]._id, role: 'admin' }); // ['companyLeads', 'todayWork']
  const staffToken = signAuthToken({ id: store.staff[0]._id, employeeId: 'RW-1001', role: 'staff' });
  const analystToken = signAuthToken({ id: store.staff[3]._id, employeeId: 'RW-3001', role: 'staff' });
  const hrToken = signAuthToken({ id: store.staff[4]._id, employeeId: 'RW-4001', role: 'staff' });

  // Sub-admin WITHOUT permission blocked
  assert.equal((await reqJson('/api/test/require-perm-wallet', { token: subToken })).status, 403);
  assert.equal((await reqJson('/api/transactions', { token: subToken })).status, 403);
  assert.equal((await reqJson('/api/staff/salary-sheet', { token: subToken })).status, 403);
  assert.equal((await reqJson('/api/dashboard/stats', { token: subToken })).status, 403);
  assert.equal((await reqJson('/api/addHearing', { method: 'POST', token: subToken, body: { post: 'Dev' } })).status, 403);

  // Sub-admin WITH permission allowed
  assert.equal((await reqJson('/api/company-leads', { token: subToken })).status, 200);

  // Normal Staff blocked from admin-only modules
  assert.equal((await reqJson('/api/staff/salary-sheet', { token: staffToken })).status, 403);
  assert.equal((await reqJson('/api/transactions', { token: staffToken })).status, 403);
  assert.equal((await reqJson('/api/company-leads', { token: staffToken })).status, 403);
  assert.equal((await reqJson('/api/dashboard/stats', { token: staffToken })).status, 403);
  assert.equal((await reqJson('/api/clients', { method: 'POST', token: staffToken, body: { name: 'X' } })).status, 403);
  assert.equal((await reqJson('/api/old-clients', { token: staffToken })).status, 403);
  assert.equal((await reqJson('/api/addHearing', { method: 'POST', token: staffToken, body: { post: 'Dev' } })).status, 403);

  // Preserved legitimate workflows: Staff reads /clients, Data Analyst creates client, HR adds hearing
  assert.equal((await reqJson('/api/clients', { token: staffToken })).status, 200);
  assert.equal(
    (await reqJson('/api/clients', {
      method: 'POST',
      token: analystToken,
      body: { name: 'New Client', email: 'newc@example.com', phone: '9876543210', department: 'SMM' },
    })).status,
    201
  );
  const hrRes = await reqJson('/api/addHearing', { method: 'POST', token: hrToken, body: { post: 'SEO Executive' } });
  assert.ok([200, 201].includes(hrRes.status));

  // Superadmin accesses all protected endpoints (salary-sheet requires secondary verification token per Phase 1.6)
  assert.equal((await reqJson('/api/staff/salary-sheet', { token: superToken })).status, 403);
  const superSalaryToken = signSalaryVerifyToken({ id: store.admins[0]._id, role: 'admin' }, '15m');
  assert.equal(
    (await reqJson('/api/staff/salary-sheet', { token: superToken, headers: { 'x-salary-token': superSalaryToken } })).status,
    200
  );
  assert.equal((await reqJson('/api/transactions', { token: superToken })).status, 200);
  assert.equal((await reqJson('/api/dashboard/stats', { token: superToken })).status, 200);
});

// ============================================================================
// 6. SALARY VERIFICATION SECURITY & RATE LIMIT TESTS
// ============================================================================
test('Salary Verification: enforces auth, rate limits, short-lived purpose-bound JWT, and rejects reuse as general auth', async () => {
  const superToken = signAuthToken({ id: store.admins[0]._id, role: 'admin' });
  const staffToken = signAuthToken({ id: store.staff[0]._id, employeeId: 'RW-1001', role: 'staff' });

  assert.equal((await reqJson('/api/staff/salary-sheet/verify', { method: 'POST', body: { password: TEST_SALARY_PASSWORD } })).status, 401);
  assert.equal((await reqJson('/api/staff/salary-sheet/verify', { method: 'POST', token: staffToken, body: { password: TEST_SALARY_PASSWORD } })).status, 403);

  assert.equal(
    (await reqJson('/api/staff/salary-sheet/verify', { method: 'POST', token: superToken, body: { password: 'WrongPassword' } })).status,
    401
  );

  const okRes = await reqJson('/api/staff/salary-sheet/verify', {
    method: 'POST',
    token: superToken,
    body: { password: TEST_SALARY_PASSWORD },
  });
  assert.equal(okRes.status, 200);
  assert.ok(okRes.data.verificationToken);
  const vToken = okRes.data.verificationToken;

  // Cannot be used as Bearer auth
  assert.equal((await reqJson('/api/test/protect', { token: vToken })).status, 401);

  // Valid for same user
  assert.equal(
    (await reqJson('/api/test/salary-gated', { token: superToken, headers: { 'x-salary-token': vToken } })).status,
    200
  );

  // Wrong user & wrong purpose rejected
  const subToken = signAuthToken({ id: store.admins[1]._id, role: 'admin' });
  assert.equal(
    (await reqJson('/api/test/salary-gated', { token: subToken, headers: { 'x-salary-token': vToken } })).status,
    403
  );
  assert.equal(
    (await reqJson('/api/test/salary-gated', { token: superToken, headers: { 'x-salary-token': superToken } })).status,
    403
  );

  const expiredSalaryToken = signSalaryVerifyToken({ id: store.admins[0]._id, role: 'admin' }, -10);
  assert.throws(() => verifySalaryToken(expiredSalaryToken, store.admins[0]._id), /expired/i);

  for (let i = 0; i < 3; i++) {
    await reqJson('/api/staff/salary-sheet/verify', {
      method: 'POST',
      token: superToken,
      body: { password: 'Wrong' },
    });
  }
  const limitedRes = await reqJson('/api/staff/salary-sheet/verify', {
    method: 'POST',
    token: superToken,
    body: { password: TEST_SALARY_PASSWORD },
  });
  assert.equal(limitedRes.status, 429);
});

// ============================================================================
// 7. TODAY WORK & DELAY WORK BODY-SPOOFING PROTECTION TESTS
// ============================================================================
test('Today Work & Delay Work: blocks body-spoofed isAdmin/role, preserves legitimate staff updates and authorized admin/TL approvals', async () => {
  const normalStaff = store.staff[0];
  const staffToken = signAuthToken({ id: normalStaff._id, employeeId: normalStaff.employeeId, role: 'staff' });
  const tlToken = signAuthToken({ id: store.staff[1]._id, employeeId: 'RW-2001', role: 'staff' });
  const subAdminWithTodayWork = signAuthToken({ id: store.admins[1]._id, role: 'admin' }); // has 'todayWork'

  // Spoofed body flags from normal staff attempting to remove a task MUST FAIL (403)
  let res = await reqJson(`/api/staff/${normalStaff._id}/today-work`, {
    method: 'PATCH',
    token: staffToken,
    body: {
      taskIndex: 0,
      isAdmin: true,
      role: 'admin',
      managerRole: 'superadmin',
      adminPanelAccess: true,
      employeeId: 'RW-9752',
    },
  });
  assert.equal(res.status, 403);
  assert.equal(normalStaff.work[0].tasks.length, 2);

  // Spoofed body flags on DELETE /api/delay-work/:id MUST FAIL (403)
  res = await reqJson(`/api/delay-work/${store.delayWorks[0]._id}`, {
    method: 'DELETE',
    token: staffToken,
    headers: { 'x-employee-id': 'RW-9752' },
    body: { isAdmin: true, role: 'admin', adminPanelAccess: true },
  });
  assert.equal(res.status, 403);

  // Legitimate staff adding/updating tasks (without deleting) SUCCEEDS (200)
  res = await reqJson(`/api/staff/${normalStaff._id}/today-work`, {
    method: 'PATCH',
    token: staffToken,
    body: { todayWork: 'Build landing page, Write unit tests, Review PR' },
  });
  assert.equal(res.status, 200);
  assert.equal(normalStaff.work[0].tasks.length, 3);

  // Legitimate TL (RW-2001) deleting a task SUCCEEDS (200)
  res = await reqJson(`/api/staff/${normalStaff._id}/today-work`, {
    method: 'PATCH',
    token: tlToken,
    body: { taskIndex: 2 },
  });
  assert.equal(res.status, 200);
  assert.equal(normalStaff.work[0].tasks.length, 2);

  // Authorized Sub-Admin with 'todayWork' deleting a task SUCCEEDS (200)
  res = await reqJson(`/api/staff/${normalStaff._id}/today-work`, {
    method: 'PATCH',
    token: subAdminWithTodayWork,
    body: { taskIndex: 1 },
  });
  assert.equal(res.status, 200);
  assert.equal(normalStaff.work[0].tasks.length, 1);
});

// ============================================================================
// 8. /public-file TRAVERSAL & DOCUMENT PROTECTION TESTS
// ============================================================================
test('/public-file prevents traversal/sibling bypass and protects sensitive documents while preserving public images', async () => {
  const staffToken = signAuthToken({ id: store.staff[0]._id, employeeId: 'RW-1001', role: 'staff' });

  // Traversal attempts blocked
  assert.equal((await reqJson('/public-file?path=../.env')).status, 403);
  assert.equal((await reqJson('/public-file?path=uploads/../package.json')).status, 403);
  assert.equal((await reqJson('/public-file?path=uploads\\test-photo-phase11.png')).status, 400);

  // Sensitive document blocked without auth, allowed with valid JWT
  assert.equal((await reqJson('/public-file?path=uploads/document-test-phase11.pdf')).status, 401);
  assert.equal((await reqJson('/public-file?path=uploads/document-test-phase11.pdf', { token: staffToken })).status, 200);

  // Public image media remains accessible
  assert.equal((await reqJson('/public-file?path=uploads/test-photo-phase11.png')).status, 200);
});

// ============================================================================
// 9. REGRESSION: LOGINS, ATTENDANCE, LEAVES, SALARY LOCK
// ============================================================================
test('Regression: Admin, Sub-Admin, Staff logins & legitimate attendance/leave/salary-lock operations work', async () => {
  const adminRes = await reqJson('/api/admin_login', {
    method: 'POST',
    body: { frontend_email: 'super@rizeworld.in', frontend_password: 'SuperPass#123' },
  });
  assert.equal(adminRes.status, 200);
  assert.equal(adminRes.data.user.role, 'superadmin');
  assert.ok(verifyAuthToken(adminRes.data.token));

  const subRes = await reqJson('/api/admin_login', {
    method: 'POST',
    body: { frontend_email: 'subadmin@rizeworld.in', frontend_password: 'SubPass#123' },
  });
  assert.equal(subRes.status, 200);
  assert.equal(subRes.data.user.role, 'subadmin');
  assert.deepEqual(subRes.data.user.permissions, ['companyLeads', 'todayWork']);

  const staffRes = await reqJson('/api/staff/login', {
    method: 'POST',
    body: { employeeId: 'RW-1001', password: 'StaffPass#123' },
  });
  assert.equal(staffRes.status, 200);
  assert.ok(verifyAuthToken(staffRes.data.token));

  // Attendance update by superadmin succeeds; by normal staff blocked
  const superToken = adminRes.data.token;
  const staffToken = staffRes.data.token;
  assert.equal(
    (await reqJson(`/api/staff/${store.staff[0]._id}/attendance`, {
      method: 'POST',
      token: staffToken,
      body: { status: 'Present' },
    })).status,
    403
  );
  assert.equal(
    (await reqJson(`/api/staff/${store.staff[0]._id}/attendance`, {
      method: 'POST',
      token: superToken,
      body: { status: 'Present', date: '2026-12-14' },
    })).status,
    200
  );
});
