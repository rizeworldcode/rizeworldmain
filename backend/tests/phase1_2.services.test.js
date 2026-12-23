const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

// Isolated test env before importing backend modules
process.env.NODE_ENV = 'test';
process.env.SECRET_KEY = process.env.SECRET_KEY || 'test-only-super-secure-jwt-secret-key-2026!';
process.env.SALARY_SHEET_PASSWORD = process.env.SALARY_SHEET_PASSWORD || 'TestSalaryGate#2026';

const Admin = require('../src/models/adminModel');
const Staff = require('../src/models/Staff');
const Client = require('../src/models/Client');
const OldClient = require('../src/models/OldClient');
const Transaction = require('../src/models/Transaction');
const cache = require('../src/utils/cache');
const { signAuthToken, signSalaryVerifyToken } = require('../src/utils/jwtConfig');

const money = require('../src/utils/money');
const clientAccountService = require('../src/services/clientAccountService');
const paymentService = require('../src/services/paymentService');
const transactionService = require('../src/services/transactionService');
const revenueService = require('../src/services/revenueService');
const dashboardService = require('../src/services/dashboardService');
const salaryService = require('../src/services/salaryService');

const clientPaymentRoutes = require('../src/routes/ClientAmountPaid');
const transactionRoutes = require('../src/routes/transactionRoutes');
const dashboardRoutes = require('../src/routes/dashboardRoutes');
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

function makeDoc(data, hooks = {}) {
  const doc = {
    ...data,
    markModified() {},
    toObject() { return { ...this }; },
    async save() {
      if (typeof hooks.onSave === 'function') {
        await hooks.onSave(this);
      }
      return this;
    },
  };
  return doc;
}

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api', clientPaymentRoutes);
  app.use('/api/transactions', transactionRoutes);
  app.use('/api/dashboard', dashboardRoutes);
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
              resolve({ status: res.statusCode, body: parsed });
            });
          });
        }
      );
      req.on('error', (err) => {
        server.close(() => reject(err));
      });
      if (payload) req.write(payload);
      req.end();
    });
  });
}

// Track original static methods for clean restoration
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
      for (const [obj, prop, orig] of originals.reverse()) {
        obj[prop] = orig;
      }
    });
}

test('Money utilities prevent IEEE-754 floating point drift and compensate on failed non-atomic write', async () => {
  assert.equal(money.addMoney(0.1, 0.2), 0.3);
  assert.equal(money.subMoney(19999.99, 9999.99), 10000);
  assert.equal(money.sumMoney([{ amount: 100.1 }, { amount: 200.2 }, { amount: 300.3 }], (x) => x.amount), 600.6);
  assert.equal(money.clampNonNegative(-50), 0);

  assert.deepEqual(money.validateOnlineUtr('online', '12345'), {
    valid: false,
    utr: '12345',
    message: 'UTR number must be between 12 and 16 characters for online mode.',
  });
  assert.equal(money.validateOnlineUtr('online', 'UTR123456789012').valid, true);
  assert.equal(money.validateOnlineUtr('cash', '').utr, '');

  let compensated = false;
  await assert.rejects(
    money.runWithOptionalTransaction(
      async (session) => {
        assert.equal(session, null);
        throw new Error('Simulated step-2 write failure');
      },
      {
        mongooseConnection: { readyState: 0 },
        compensate: async () => {
          compensated = true;
        },
      }
    ),
    /Simulated step-2 write failure/
  );
  assert.equal(compensated, true);
});

test('Client account service computes canonical balances, cycles, and normalized department amounts', () => {
  const client = {
    totalPrice: 50000,
    paidAmount: 20000,
    payments: [{ amount: 12000 }, { amount: 8000 }],
    history: [
      { totalPrice: 30000, paidAmount: 30000, payments: [{ amount: 30000 }] },
    ],
  };

  const summary = clientAccountService.calculateAccountSummary(client, { modelName: 'Client' });
  assert.deepEqual(summary, {
    totalAmount: 50000,
    grossPaid: 20000,
    refunds: 0,
    netPaid: 20000,
    pendingAmount: 30000,
    paymentsCount: 2,
    paymentsSum: 20000,
    storedPaidMatchesPayments: true,
  });

  const delta = clientAccountService.applyBalanceDelta(client, 15000, { modelName: 'Client' });
  assert.equal(delta.paidAmount, 35000);
  assert.equal(delta.pendingAmount, 15000);

  const oldSummary = clientAccountService.calculateAccountSummary(
    { totalAmount: 25000, paidAmount: 10000, payments: [] },
    { modelName: 'OldClient' }
  );
  assert.equal(oldSummary.totalAmount, 25000);
  assert.equal(oldSummary.netPaid, 10000);
  assert.equal(oldSummary.pendingAmount, 15000);

  const dept = clientAccountService.normalizeDepartmentAmounts('{"SEO": 10000.555, "SMM": -5, "Web": 5000}');
  assert.deepEqual(dept, { SEO: 10000.56, SMM: 0, Web: 5000 });
});

test('Payment service handles partial/multiple payments, invalid inputs, duplicate UTR, and duplicate idempotencyKey', async () => {
  const clientId = new mongoose.Types.ObjectId().toString();
  const clientDoc = makeDoc({
    _id: clientId,
    name: 'Acme Corp',
    totalPrice: 20000,
    paidAmount: 0,
    pendingAmount: 20000,
    payments: [],
    history: [{ totalPrice: 10000, paidAmount: 5000, pendingAmount: 5000, payments: [{ amount: 5000, mode: 'Cash' }] }],
  });

  await withStubs(
    [
      [Client, 'findById', (id) => mockQuery(String(id) === clientId ? clientDoc : null)],
      [OldClient, 'findById', () => mockQuery(null)],
      [Transaction, 'findOne', () => mockQuery(null)],
      [
        Client,
        'findOne',
        (filter) => {
          const regex = filter?.$or?.[0]?.['payments.utr'];
          const matched = regex && (clientDoc.payments || []).some((p) => regex.test(p.utr || ''));
          return mockQuery(matched ? clientDoc : null);
        },
      ],
      [OldClient, 'findOne', () => mockQuery(null)],
    ],
    async () => {
      // 1. Valid first partial cash payment
      const res1 = await paymentService.recordClientPayment({
        clientId,
        payingAmount: 7500.25,
        mode: 'cash',
        date: '2026-08-05',
        idempotencyKey: 'pay-key-1',
      });
      assert.equal(res1.client.paidAmount, 7500.25);
      assert.equal(res1.client.pendingAmount, 12499.75);
      assert.equal(res1.client.payments.length, 1);

      // 2. Duplicate idempotencyKey blocked cleanly
      await assert.rejects(
        paymentService.recordClientPayment({
          clientId,
          payingAmount: 7500.25,
          mode: 'cash',
          idempotencyKey: 'pay-key-1',
        }),
        (err) => err.statusCode === 409
      );

      // 3. Valid second online payment with 14-char UTR
      const res2 = await paymentService.recordClientPayment({
        clientId,
        payingAmount: 5000,
        mode: 'online',
        utr: 'UTR998877665544',
        date: '2026-08-06',
      });
      assert.equal(res2.client.paidAmount, 12500.25);
      assert.equal(res2.client.pendingAmount, 7499.75);

      // 4. Duplicate Online UTR rejected with 409
      await assert.rejects(
        paymentService.recordClientPayment({
          clientId,
          payingAmount: 1000,
          mode: 'online',
          utr: 'UTR998877665544',
        }),
        (err) => err.statusCode === 409
      );

      // 5. Overpayment, non-positive amount, and invalid short UTR rejected with 400
      await assert.rejects(
        paymentService.recordClientPayment({
          clientId,
          payingAmount: 0,
          mode: 'cash',
        }),
        (err) => err.statusCode === 400
      );

      await assert.rejects(
        paymentService.recordClientPayment({
          clientId,
          payingAmount: 1000,
          mode: 'online',
          utr: 'SHORT123',
        }),
        (err) => err.statusCode === 400 && err.message.includes('12 and 16')
      );

      await assert.rejects(
        paymentService.recordClientPayment({
          clientId,
          payingAmount: 8000,
          mode: 'cash',
        }),
        (err) => err.statusCode === 400 && err.message.includes('cannot exceed')
      );

      // 6. History cycle payment updates only history[0]
      const resHist = await paymentService.recordClientPayment({
        clientId,
        payingAmount: 2500,
        mode: 'cash',
        historyIndex: 0,
      });
      assert.equal(resHist.isHistory, true);
      assert.equal(clientDoc.history[0].paidAmount, 7500);
      assert.equal(clientDoc.history[0].pendingAmount, 2500);
      // Active balance untouched
      assert.equal(clientDoc.pendingAmount, 7499.75);
    }
  );
});

test('Transaction service deduplicates linked payments, reconciles edits/deletes, and compensates on DB failure', async () => {
  const clientId = new mongoose.Types.ObjectId();
  const txId1 = new mongoose.Types.ObjectId();
  const staffId = new mongoose.Types.ObjectId();

  const clientStore = [
    makeDoc({
      _id: clientId,
      name: 'Delta Retail',
      totalPrice: 30000,
      paidAmount: 15000,
      pendingAmount: 15000,
      payments: [
        // Linked to txStore[0] (must NOT be double counted)
        { _id: new mongoose.Types.ObjectId(), date: new Date('2026-08-10T10:00:00Z'), amount: 10000, mode: 'Online', utr: 'UTR111122223333' },
        // Direct ClientAmountPaid payment (no Transaction doc; MUST be counted once)
        { _id: new mongoose.Types.ObjectId(), date: new Date('2026-08-11T10:00:00Z'), amount: 5000, mode: 'Cash', utr: '' },
      ],
      history: [],
    }),
  ];

  const txStore = [
    makeDoc({
      _id: txId1,
      type: 'client_payment',
      name: 'Delta Retail',
      amount: 10000,
      date: new Date('2026-08-10T10:00:00Z'),
      mode: 'online',
      method: 'bank_transfer',
      utrNumber: 'UTR111122223333',
      referenceId: clientId,
      referenceModel: 'Client',
      createdAt: new Date('2026-08-10T10:00:00Z'),
    }),
    makeDoc({
      _id: new mongoose.Types.ObjectId(),
      type: 'salary',
      name: 'Neha',
      amount: 4000,
      date: new Date('2026-08-12T10:00:00Z'),
      mode: 'online',
      referenceId: staffId,
      referenceModel: 'Staff',
      createdAt: new Date('2026-08-12T10:00:00Z'),
    }),
    makeDoc({
      _id: new mongoose.Types.ObjectId(),
      type: 'other_expenses',
      name: 'Office Rent',
      amount: 2000,
      date: new Date('2026-08-12T12:00:00Z'),
      mode: 'cash',
      createdAt: new Date('2026-08-12T12:00:00Z'),
    }),
  ];

  let deletedOrphanId = null;

  await withStubs(
    [
      [Transaction, 'find', () => mockQuery(txStore)],
      [Transaction, 'findById', (id) => mockQuery(txStore.find((t) => String(t._id) === String(id)) || null)],
      [
        Transaction,
        'findByIdAndDelete',
        (id) => {
          deletedOrphanId = String(id);
          const idx = txStore.findIndex((t) => String(t._id) === String(id));
          if (idx !== -1) txStore.splice(idx, 1);
          return mockQuery({ _id: id });
        },
      ],
      [Transaction, 'findOne', () => mockQuery(null)],
      [Client, 'find', () => mockQuery(clientStore)],
      [Client, 'findById', (id) => mockQuery(clientStore.find((c) => String(c._id) === String(id)) || null)],
      [Client, 'findOne', () => mockQuery(null)],
      [OldClient, 'find', () => mockQuery([])],
      [OldClient, 'findById', () => mockQuery(null)],
      [OldClient, 'findOne', () => mockQuery(null)],
    ],
    async () => {
      // 1. Unified ledger emits 4 entries (10000 deduplicated + 5000 direct + 4000 salary + 2000 expense), NOT 5
      const ledger = await transactionService.getUnifiedLedger();
      assert.equal(ledger.length, 4);

      const rev = revenueService.summarizeLedgerEntries(ledger);
      assert.equal(rev.totalIncome, 15000);
      assert.equal(rev.totalPaidSalary, 4000);
      assert.equal(rev.totalOtherExpenses, 2000);
      assert.equal(rev.totalExpense, 6000);
      assert.equal(rev.totalRevenue, 9000);

      // 2. Updating the linked Transaction updates Client.paidAmount & pendingAmount accurately
      await transactionService.updateTransaction(String(txId1), { amount: 12000 });
      assert.equal(txStore[0].amount, 12000);
      assert.equal(clientStore[0].paidAmount, 17000);
      assert.equal(clientStore[0].pendingAmount, 13000);

      // 3. Deleting the linked Transaction reverts Client payment & restores pendingAmount
      await transactionService.deleteTransaction(String(txId1));
      assert.equal(clientStore[0].paidAmount, 5000);
      assert.equal(clientStore[0].pendingAmount, 25000);
      assert.equal(clientStore[0].payments.length, 1);

      // 4. Failed second-step Client save compensates by deleting newly created Transaction
      const originalSave = Transaction.prototype.save;
      Transaction.prototype.save = async function () {
        this._id = this._id || new mongoose.Types.ObjectId();
        txStore.push(this);
        return this;
      };
      const origClientSave = clientStore[0].save;
      clientStore[0].save = async function () {
        throw new Error('Disk write error on client');
      };
      try {
        await assert.rejects(
          transactionService.createTransaction({
            type: 'client_payment',
            name: 'Delta Retail',
            amount: 3000,
            mode: 'cash',
            date: '2026-08-15',
            referenceId: String(clientId),
            referenceModel: 'Client',
          }),
          /Disk write error on client/
        );
        assert.ok(deletedOrphanId, 'Expected compensating delete of orphaned Transaction');
      } finally {
        Transaction.prototype.save = originalSave;
        clientStore[0].save = origClientSave;
      }
    }
  );
});

test('Salary service matches salaryCalculator rules and handles advance + clear + revert lifecycle', async () => {
  const empHourly = {
    name: 'Aarav',
    employeeId: 'RW-101',
    role: 'SEO Executive',
    monthlySalary: 30000,
    joiningDate: new Date(2026, 6, 1),
    clock: [
      // 1 day worked 10h => 8.5 + (10 - 9) = 9.5h
      { date: new Date(2026, 6, 1), totalHours: '10h 0m', sessions: [{ clockOut: new Date() }] },
    ],
    attendance: [],
    leaves: [],
    advances: [{ _id: 'adv1', amount: 2000, settledAmount: 0, status: 'Pending' }],
    salaryHistory: [],
  };

  // July 2026 cycle has 4 Sundays (Jul 5, 12, 19, 26) + 1 worked day (Jul 1) + 1 free casual leave (Jul 2)
  // Verify cycle helpers and daily-rated staff
  assert.equal(salaryService.getCurrentSalaryCycleMonth(new Date(2026, 6, 15)), 'July 2026');
  assert.equal(salaryService.getCurrentSalaryCycleMonth(new Date(2026, 7, 1)), 'August 2026');

  const julyHourly = salaryService.calculatePayoutForMonth(empHourly, 'July 2026', new Date(2026, 7, 10));
  assert.equal(julyHourly.baseSalary, 30000);
  assert.equal(julyHourly.totalPendingAdvance, 2000);
  assert.equal(julyHourly.isDailyRated, false);
  // 1 day worked (9.5h) + 4 Sundays (34h) + 1 free casual leave (8.5h) = 52h * (30000 / 255) = 6118
  assert.equal(julyHourly.earnedSalary, Math.round(52 * (30000 / 255)));

  const empDaily = {
    name: 'Ramesh',
    employeeId: 'RW-102',
    role: 'Driver',
    monthlySalary: 15000,
    joiningDate: new Date(2026, 6, 1),
    attendance: [
      { date: new Date(2026, 6, 3), status: 'Absent' },
      { date: new Date(2026, 6, 4), status: 'Half-Day' },
    ],
    clock: [],
    advances: [],
    salaryHistory: [],
  };
  const julyDaily = salaryService.calculatePayoutForMonth(empDaily, 'July 2026', new Date(2026, 7, 10));
  assert.equal(julyDaily.isDailyRated, true);
  // 28.5 present credits out of 30 * (15000/30 = 500) = 14250
  assert.equal(julyDaily.earnedSalary, 14250);
  assert.equal(julyDaily.absentDays, 1);
  assert.equal(julyDaily.halfDays, 1);

  // Full clearSalary + revertSalary persistence flow
  const staffId = new mongoose.Types.ObjectId();
  const staffDoc = makeDoc({
    _id: staffId,
    name: 'Aarav',
    employeeId: 'RW-101',
    monthlySalary: 30000,
    salaryStatus: 'Pending',
    advances: [
      { _id: new mongoose.Types.ObjectId(), amount: 1500, settledAmount: 0, status: 'Pending' },
      { _id: new mongoose.Types.ObjectId(), amount: 1000, settledAmount: 0, status: 'Pending' },
    ],
    salaryHistory: [],
  });

  const createdSalaryTxs = [];
  let deletedFilter = null;

  await withStubs(
    [
      [Staff, 'findById', (id) => mockQuery(String(id) === String(staffId) ? staffDoc : null)],
      [Transaction, 'create', async (doc) => { createdSalaryTxs.push(doc); return doc; }],
      [Transaction, 'deleteMany', async (filter) => { deletedFilter = filter; return { deletedCount: 1 }; }],
    ],
    async () => {
      await salaryService.clearSalary(String(staffId), {
        month: 'July 2026',
        baseSalary: 30000,
        earnedSalary: 28000,
        advanceDeduction: 2000,
        payoutSalary: 26000,
        mode: 'online',
        utrNumber: 'UTR777788889999',
      });

      assert.equal(staffDoc.salaryStatus, 'Paid');
      assert.equal(staffDoc.advances[0].status, 'Settled');
      assert.equal(staffDoc.advances[0].settledAmount, 1500);
      assert.equal(staffDoc.advances[1].status, 'Pending');
      assert.equal(staffDoc.advances[1].settledAmount, 500);
      assert.equal(staffDoc.salaryHistory.length, 1);
      assert.equal(staffDoc.salaryHistory[0].advanceBalanceRemaining, 500);
      assert.equal(createdSalaryTxs.length, 1);
      assert.equal(createdSalaryTxs[0].type, 'salary');
      assert.equal(createdSalaryTxs[0].amount, 26000);

      await salaryService.revertSalary(String(staffId), { month: 'July 2026' });
      assert.equal(staffDoc.salaryStatus, 'Pending');
      assert.equal(staffDoc.salaryHistory.length, 0);
      assert.equal(staffDoc.advances[0].status, 'Pending');
      assert.equal(staffDoc.advances[0].settledAmount, 0);
      assert.equal(staffDoc.advances[1].settledAmount, 0);
      assert.equal(deletedFilter.type, 'salary');
    }
  );
});

test('Reconciliation & RBAC HTTP integration: dashboard stats, revenue analytics, transactions, and staff isolation', async () => {
  const adminId = new mongoose.Types.ObjectId().toString();
  const subAdminId = new mongoose.Types.ObjectId().toString();
  const staffId = new mongoose.Types.ObjectId().toString();
  const clientId = new mongoose.Types.ObjectId();

  const superAdmin = makeDoc({ _id: adminId, email: 'owner@rize.in', role: 'superadmin', isActive: true, permissions: [] });
  const staffUser = makeDoc({ _id: staffId, name: 'Normal Staff', role: 'Digital Marketer', isRemoved: false });
  const subAdminNoSalary = makeDoc({
    _id: subAdminId,
    email: 'sub@rize.in',
    role: 'subadmin',
    isActive: true,
    permissions: ['dashboard', 'wallet'],
  });

  const adminToken = signAuthToken({ id: adminId, role: 'admin' });
  const subAdminToken = signAuthToken({ id: subAdminId, role: 'admin' });
  const staffToken = signAuthToken({ id: staffId, role: 'staff' });
  const salaryToken = signSalaryVerifyToken({ id: adminId, role: 'admin' });

  const clientDoc = makeDoc({
    _id: clientId,
    name: 'Reconcile Co',
    totalPrice: 40000,
    paidAmount: 15000,
    pendingAmount: 25000,
    payments: [
      { _id: new mongoose.Types.ObjectId(), date: new Date('2026-08-18T10:00:00Z'), amount: 15000, mode: 'Cash', utr: '' },
    ],
    history: [],
  });

  const txDocs = [
    makeDoc({
      _id: new mongoose.Types.ObjectId(),
      type: 'salary',
      name: 'Neha',
      amount: 5000,
      date: new Date('2026-08-19T10:00:00Z'),
      mode: 'online',
      referenceModel: 'Staff',
    }),
    makeDoc({
      _id: new mongoose.Types.ObjectId(),
      type: 'other_expenses',
      name: 'Ads Spend',
      amount: 3000,
      date: new Date('2026-08-19T11:00:00Z'),
      mode: 'online',
    }),
  ];

  const app = buildApp();

  await withStubs(
    [
      [
        Admin,
        'findById',
        (id) => {
          if (String(id) === adminId) return mockQuery(superAdmin);
          if (String(id) === subAdminId) return mockQuery(subAdminNoSalary);
          return mockQuery(null);
        },
      ],
      [Staff, 'findById', (id) => mockQuery(String(id) === staffId ? staffUser : null)],
      [Staff, 'find', () => mockQuery([staffUser])],
      [Client, 'countDocuments', async () => 1],
      [Client, 'find', () => mockQuery([clientDoc])],
      [Client, 'findById', (id) => mockQuery(String(id) === String(clientId) ? clientDoc : null)],
      [Client, 'findOne', () => mockQuery(null)],
      [OldClient, 'find', () => mockQuery([])],
      [OldClient, 'findById', () => mockQuery(null)],
      [OldClient, 'findOne', () => mockQuery(null)],
      [Transaction, 'find', () => mockQuery(txDocs)],
      [Transaction, 'findOne', () => mockQuery(null)],
    ],
    async () => {
      // 1. Canonical reconciliation across stats, analytics, and transactions
      const statsRes = await requestApp(app, 'GET', '/api/dashboard/stats', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(statsRes.status, 200);

      const analyticsRes = await requestApp(app, 'GET', '/api/dashboard/revenue-analytics?period=month', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(analyticsRes.status, 200);

      const txRes = await requestApp(app, 'GET', '/api/transactions', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(txRes.status, 200);

      const canonicalTotals = revenueService.summarizeLedgerEntries(txRes.body.data);
      assert.equal(statsRes.body.data.totalClientRevenue, 15000);
      assert.equal(statsRes.body.data.totalPaidSalary, 5000);
      assert.equal(statsRes.body.data.totalRevenue, 7000);

      assert.equal(analyticsRes.body.data.totalIncome, statsRes.body.data.totalClientRevenue);
      assert.equal(analyticsRes.body.data.totalPaidSalary, statsRes.body.data.totalPaidSalary);
      assert.equal(analyticsRes.body.data.totalRevenue, statsRes.body.data.totalRevenue);

      assert.equal(canonicalTotals.totalIncome, analyticsRes.body.data.totalIncome);
      assert.equal(canonicalTotals.totalExpense, analyticsRes.body.data.totalExpense);
      assert.equal(canonicalTotals.totalRevenue, analyticsRes.body.data.totalRevenue);

      // 2. ClientAmountPaid controller returns single clean response (no 403 duplicate send crash)
      const payRes = await requestApp(app, 'POST', `/api/clientPayment/${clientId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { payingAmount: 5000, mode: 'Cash', date: '2026-08-20' },
      });
      assert.equal(payRes.status, 200);
      assert.equal(payRes.body.success, true);
      assert.equal(clientDoc.paidAmount, 20000);
      assert.equal(clientDoc.pendingAmount, 20000);

      // 3. Ordinary staff must NOT access salary-sheet, transactions, client payment, or dashboard
      const staffSalary = await requestApp(app, 'GET', '/api/staff/salary-sheet', {
        headers: { Authorization: `Bearer ${staffToken}` },
      });
      assert.equal(staffSalary.status, 403);

      const staffTx = await requestApp(app, 'GET', '/api/transactions', {
        headers: { Authorization: `Bearer ${staffToken}` },
      });
      assert.equal(staffTx.status, 403);

      const staffPay = await requestApp(app, 'POST', `/api/clientPayment/${clientId}`, {
        headers: { Authorization: `Bearer ${staffToken}` },
        body: { payingAmount: 1000, mode: 'Cash' },
      });
      assert.equal(staffPay.status, 403);

      const staffDash = await requestApp(app, 'GET', '/api/dashboard/stats', {
        headers: { Authorization: `Bearer ${staffToken}` },
      });
      assert.equal(staffDash.status, 403);

      // Also check dashboardService & revenueService day/week chart buckets directly after the ₹5000 payment
      const dayAnalytics = await revenueService.getCanonicalRevenueAnalytics('day');
      assert.equal(dayAnalytics.chartData.length, 7);
      assert.equal(dayAnalytics.totalRevenue, 12000);
      const weekAnalytics = await revenueService.getCanonicalRevenueAnalytics('week');
      assert.equal(weekAnalytics.chartData.length, 4);
      assert.equal(weekAnalytics.totalRevenue, 12000);
      const directStats = await dashboardService.getDashboardStatsData();
      assert.equal(directStats.totalRevenue, 12000);

      // Sub-admin with dashboard/wallet permission CAN read stats/transactions, but CANNOT access salary-sheet
      const subDash = await requestApp(app, 'GET', '/api/dashboard/stats', {
        headers: { Authorization: `Bearer ${subAdminToken}` },
      });
      assert.equal(subDash.status, 200);

      const subSalary = await requestApp(app, 'GET', '/api/staff/salary-sheet', {
        headers: { Authorization: `Bearer ${subAdminToken}`, 'x-salary-verify-token': salaryToken },
      });
      assert.equal(subSalary.status, 403);
    }
  );
});
