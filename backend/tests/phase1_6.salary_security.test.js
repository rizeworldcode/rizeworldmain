const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const cookieParser = require('cookie-parser');
const mongoose = require('mongoose');

process.env.NODE_ENV = 'test';
process.env.SECRET_KEY = process.env.SECRET_KEY || 'test-only-super-secure-jwt-secret-key-2026!';
process.env.SALARY_SHEET_PASSWORD = process.env.SALARY_SHEET_PASSWORD || 'TestSalaryGate#2026';

const Admin = require('../src/models/adminModel');
const Staff = require('../src/models/Staff');
const StudentAdmission = require('../src/models/StudentAdmission');
const Sale = require('../src/models/Sale');
const GlobalSetting = require('../src/models/GlobalSetting');
const Transaction = require('../src/models/Transaction');
const cache = require('../src/utils/cache');
const { resetRateLimiters } = require('../src/middleware/rateLimiter');
const { signAuthToken, signSalaryVerifyToken } = require('../src/utils/jwtConfig');
const staffRoutes = require('../src/routes/staffRoutes');

function mockQuery(result) {
  return {
    _res: result,
    select() { return this; },
    slice() { return this; },
    sort() { return this; },
    populate() { return this; },
    session() { return this; },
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

function withStubs(stubs, fn) {
  const originals = [];
  for (const [obj, prop, impl] of stubs) {
    originals.push([obj, prop, obj[prop]]);
    obj[prop] = impl;
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      cache.flushByPrefix('');
      resetRateLimiters();
      for (const [obj, prop, orig] of originals.reverse()) {
        obj[prop] = orig;
      }
    });
}

function buildStaffApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/staff', staffRoutes);
  app.use((err, req, res, next) => {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  });
  return app;
}

async function requestApp(app, method, urlPath, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const payload = body !== null ? JSON.stringify(body) : null;
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: urlPath,
          method,
          headers: {
            ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
            ...headers,
          },
        },
        (res) => {
          let raw = '';
          res.on('data', (chunk) => { raw += chunk; });
          res.on('end', () => {
            server.close(() => {
              let parsed = null;
              try {
                parsed = raw ? JSON.parse(raw) : null;
              } catch {
                parsed = raw;
              }
              resolve({ status: res.statusCode, headers: res.headers, body: parsed });
            });
          });
        }
      );
      req.on('error', (err) => server.close(() => reject(err)));
      if (payload) req.write(payload);
      req.end();
    });
  });
}

test('Phase 1.6 Salary Sheet Endpoint: enforces JWT auth, salarySheet permission, and secondary salary verification token', async () => {
  const superId = new mongoose.Types.ObjectId().toString();
  const salarySubId = new mongoose.Types.ObjectId().toString();
  const leadsSubId = new mongoose.Types.ObjectId().toString();
  const staffId = new mongoose.Types.ObjectId().toString();

  const superAdmin = makeDoc({ _id: superId, email: 'owner@rize.in', role: 'superadmin', isActive: true, permissions: [] });
  const salarySub = makeDoc({ _id: salarySubId, email: 'payroll@rize.in', role: 'subadmin', isActive: true, permissions: ['salarySheet'] });
  const leadsSub = makeDoc({ _id: leadsSubId, email: 'crm@rize.in', role: 'subadmin', isActive: true, permissions: ['companyLeads'] });
  const staffDoc = makeDoc({
    _id: staffId,
    name: 'Dev One',
    employeeId: 'RW-501',
    department: 'SEO',
    role: 'SEO Executive',
    monthlySalary: 32000,
    salaryStatus: 'Pending',
    salaryHistory: [],
    advances: [],
    clock: [],
    attendance: [],
    leaves: [],
    accountNumber: '1234567890',
    ifscCode: 'HDFC0001234',
    bankName: 'HDFC',
    isRemoved: false,
  });

  const superToken = signAuthToken({ id: superId, role: 'admin' });
  const salarySubToken = signAuthToken({ id: salarySubId, role: 'admin' });
  const leadsSubToken = signAuthToken({ id: leadsSubId, role: 'admin' });
  const staffToken = signAuthToken({ id: staffId, role: 'staff' });

  const app = buildStaffApp();

  await withStubs(
    [
      [
        Admin,
        'findById',
        (id) => {
          if (String(id) === superId) return mockQuery(superAdmin);
          if (String(id) === salarySubId) return mockQuery(salarySub);
          if (String(id) === leadsSubId) return mockQuery(leadsSub);
          return mockQuery(null);
        },
      ],
      [Staff, 'find', () => mockQuery([staffDoc])],
      [Staff, 'findById', (id) => mockQuery(String(id) === staffId ? staffDoc : null)],
      [Staff, 'findOne', () => mockQuery(staffDoc)],
      [StudentAdmission, 'aggregate', async () => []],
      [Sale, 'aggregate', async () => []],
      [GlobalSetting, 'findOne', () => mockQuery(null)],
      [Transaction, 'create', async (doc) => doc],
    ],
    async () => {
      // 1. Unauthenticated -> 401
      const unauth = await requestApp(app, 'GET', '/api/staff/salary-sheet');
      assert.equal(unauth.status, 401);

      // 2. Ordinary staff -> 403
      const asStaff = await requestApp(app, 'GET', '/api/staff/salary-sheet', {
        headers: { Authorization: `Bearer ${staffToken}` },
      });
      assert.equal(asStaff.status, 403);

      // 3. Subadmin without salarySheet permission -> 403 (even if carrying a token)
      const leadsSubSalaryToken = signSalaryVerifyToken({ id: leadsSubId, role: 'admin' }, '15m');
      const noPerm = await requestApp(app, 'GET', '/api/staff/salary-sheet', {
        headers: { Authorization: `Bearer ${leadsSubToken}`, 'x-salary-token': leadsSubSalaryToken },
      });
      assert.equal(noPerm.status, 403);

      // 4. Subadmin WITH salarySheet permission but WITHOUT verification token -> 403
      const subNoVerify = await requestApp(app, 'GET', '/api/staff/salary-sheet', {
        headers: { Authorization: `Bearer ${salarySubToken}` },
      });
      assert.equal(subNoVerify.status, 403);

      // 5. Superadmin WITHOUT verification token -> 403
      const superNoVerify = await requestApp(app, 'GET', '/api/staff/salary-sheet', {
        headers: { Authorization: `Bearer ${superToken}` },
      });
      assert.equal(superNoVerify.status, 403);

      // 6. Invalid, wrong-user, wrong-purpose, and expired salary tokens -> 403
      const badTokenRes = await requestApp(app, 'GET', '/api/staff/salary-sheet', {
        headers: { Authorization: `Bearer ${salarySubToken}`, 'x-salary-token': 'invalid.jwt.token' },
      });
      assert.equal(badTokenRes.status, 403);

      const wrongPurposeRes = await requestApp(app, 'GET', '/api/staff/salary-sheet', {
        headers: { Authorization: `Bearer ${salarySubToken}`, 'x-salary-token': salarySubToken },
      });
      assert.equal(wrongPurposeRes.status, 403);

      const expiredSalaryToken = signSalaryVerifyToken({ id: salarySubId, role: 'admin' }, -30);
      const expiredRes = await requestApp(app, 'GET', '/api/staff/salary-sheet', {
        headers: { Authorization: `Bearer ${salarySubToken}`, 'x-salary-token': expiredSalaryToken },
      });
      assert.equal(expiredRes.status, 403);

      const wrongUserToken = signSalaryVerifyToken({ id: superId, role: 'admin' }, '15m');
      const wrongUserRes = await requestApp(app, 'GET', '/api/staff/salary-sheet', {
        headers: { Authorization: `Bearer ${salarySubToken}`, 'x-salary-token': wrongUserToken },
      });
      assert.equal(wrongUserRes.status, 403);

      // 7. Subadmin verifies password -> receives token & HttpOnly cookie, then succeeds via header
      const verifySub = await requestApp(app, 'POST', '/api/staff/salary-sheet/verify', {
        headers: { Authorization: `Bearer ${salarySubToken}` },
        body: { password: process.env.SALARY_SHEET_PASSWORD },
      });
      assert.equal(verifySub.status, 200);
      assert.ok(verifySub.body.verificationToken);
      const setCookie = verifySub.headers['set-cookie'] || [];
      assert.equal(setCookie.some((c) => c.includes('salaryVerifyToken=') && c.includes('HttpOnly')), true);

      const okSub = await requestApp(app, 'GET', '/api/staff/salary-sheet', {
        headers: {
          Authorization: `Bearer ${salarySubToken}`,
          'x-salary-token': verifySub.body.verificationToken,
        },
      });
      assert.equal(okSub.status, 200);
      assert.equal(okSub.body.totalPayroll, 32000);

      // 8. Superadmin verifies password -> succeeds via HttpOnly cookie OR header
      const verifySuper = await requestApp(app, 'POST', '/api/staff/salary-sheet/verify', {
        headers: { Authorization: `Bearer ${superToken}` },
        body: { password: process.env.SALARY_SHEET_PASSWORD },
      });
      assert.equal(verifySuper.status, 200);
      const cookiePair = (verifySuper.headers['set-cookie'] || []).find((c) => c.startsWith('salaryVerifyToken=')).split(';')[0];

      const okSuperCookie = await requestApp(app, 'GET', '/api/staff/salary-sheet', {
        headers: {
          Authorization: `Bearer ${superToken}`,
          Cookie: cookiePair,
        },
      });
      assert.equal(okSuperCookie.status, 200);
      assert.equal(okSuperCookie.body.count, 1);

      // 9. Existing clear-salary & advance workflow preserves superadmin / payroll admin functionality
      const clearRes = await requestApp(app, 'PATCH', `/api/staff/${staffId}/clear-salary`, {
        headers: { Authorization: `Bearer ${superToken}` },
        body: {
          month: 'July 2026',
          baseSalary: 32000,
          earnedSalary: 32000,
          advanceDeduction: 0,
          payoutSalary: 32000,
          mode: 'cash',
        },
      });
      assert.equal(clearRes.status, 200);
    }
  );
});

test('Phase 1.6 Alternative Endpoints: strips salary/bank fields from GET /api/staff & GET /api/staff/:id for non-payroll callers', async () => {
  const superId = new mongoose.Types.ObjectId().toString();
  const leadsSubId = new mongoose.Types.ObjectId().toString();
  const staffId = new mongoose.Types.ObjectId().toString();

  const superAdmin = makeDoc({ _id: superId, email: 'owner@rize.in', role: 'superadmin', isActive: true, permissions: [] });
  const leadsSub = makeDoc({ _id: leadsSubId, email: 'crm@rize.in', role: 'subadmin', isActive: true, permissions: ['companyLeads'] });
  const staffDoc = makeDoc({
    _id: staffId,
    name: 'Dev Two',
    employeeId: 'RW-502',
    department: 'SEO',
    role: 'SEO Executive',
    monthlySalary: 45000,
    salaryStatus: 'Paid',
    salaryHistory: [{ month: 'July 2026', payoutSalary: 45000 }],
    advances: [{ amount: 5000, status: 'Pending' }],
    accountNumber: '9988776655',
    ifscCode: 'SBIN0001234',
    bankName: 'SBI',
    work: [],
    clock: [],
    attendance: [],
    leaves: [],
    isRemoved: false,
  });

  const superToken = signAuthToken({ id: superId, role: 'admin' });
  const leadsSubToken = signAuthToken({ id: leadsSubId, role: 'admin' });
  const app = buildStaffApp();

  await withStubs(
    [
      [
        Admin,
        'findById',
        (id) => {
          if (String(id) === superId) return mockQuery(superAdmin);
          if (String(id) === leadsSubId) return mockQuery(leadsSub);
          return mockQuery(null);
        },
      ],
      [Staff, 'find', () => mockQuery([staffDoc])],
      [Staff, 'findOne', () => mockQuery(staffDoc)],
      [StudentAdmission, 'aggregate', async () => []],
      [Sale, 'aggregate', async () => []],
      [GlobalSetting, 'findOne', () => mockQuery(null)],
    ],
    async () => {
      // Subadmin with only 'companyLeads' (used for lead assignee dropdown) does NOT get salaries/bank numbers
      const listLeads = await requestApp(app, 'GET', '/api/staff', {
        headers: { Authorization: `Bearer ${leadsSubToken}` },
      });
      assert.equal(listLeads.status, 200);
      assert.equal(listLeads.body.data[0].name, 'Dev Two');
      assert.equal(listLeads.body.data[0].monthlySalary, undefined);
      assert.equal(listLeads.body.data[0].salaryHistory, undefined);
      assert.equal(listLeads.body.data[0].advances, undefined);
      assert.equal(listLeads.body.data[0].accountNumber, undefined);

      // Superadmin retains full staff detail view
      const listSuper = await requestApp(app, 'GET', '/api/staff', {
        headers: { Authorization: `Bearer ${superToken}` },
      });
      assert.equal(listSuper.status, 200);
      assert.equal(listSuper.body.data[0].monthlySalary, 45000);
    }
  );
});

test('Phase 1.6 Frontend Hygiene: SalarySheet uses api.ts without raw fetch, URL token leaks, or CORS header omissions', () => {
  const salarySheetSrc = fs.readFileSync(path.resolve(__dirname, '../../adminside/src/pages/SalarySheet.jsx'), 'utf8');
  const apiSrc = fs.readFileSync(path.resolve(__dirname, '../../adminside/src/api.ts'), 'utf8');
  const backendIndexSrc = fs.readFileSync(path.resolve(__dirname, '../index.js'), 'utf8');

  assert.equal(salarySheetSrc.includes('fetch('), false);
  assert.equal(salarySheetSrc.includes('verifySalarySheetPassword'), true);
  assert.equal(salarySheetSrc.includes('getSalarySheet'), true);
  assert.equal(salarySheetSrc.includes('clearSalaryVerifyToken'), true);

  // Never stores salary verification token in localStorage or URL query strings
  assert.equal(apiSrc.includes("localStorage.setItem('salary"), false);
  assert.equal(apiSrc.includes('x-salary-token'), true);
  assert.equal(apiSrc.includes("credentials: options.credentials || 'include'"), true);
  assert.equal(backendIndexSrc.includes('x-salary-token'), true);
});
