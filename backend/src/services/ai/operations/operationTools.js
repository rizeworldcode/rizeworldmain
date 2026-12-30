const crypto = require('crypto');
const { SchemaType } = require('@google/generative-ai');
const Staff = require('../../../models/Staff');
const Client = require('../../../models/Client');
const Transaction = require('../../../models/Transaction');
const DelayWork = require('../../../models/DelayWork');
const HR_hearing = require('../../../models/HR_hearingModel');
const GlobalSetting = require('../../../models/GlobalSetting');
const CompanyLead = require('../../../models/CompanyLead');
const salaryService = require('../../salaryService');
const clientAccountService = require('../../clientAccountService');
const {
  CONFIRMABLE_OPERATIONS,
  createPendingConfirmation,
} = require('../aiConfirmationService');
const { toMoney } = require('../../../utils/money');

function createOpToolError(statusCode, message, code = 'TOOL_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.publicMessage = message;
  err.code = code;
  return err;
}

function cleanStr(val, maxLen = 120) {
  return String(val || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function assertObj(raw) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw createOpToolError(400, 'Tool arguments must be a JSON object.', 'INVALID_TOOL_ARGS');
  }
  return raw;
}

function assertKeys(obj, allowed, toolName) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      throw createOpToolError(400, `Unexpected argument "${key}" for tool "${toolName}".`, 'INVALID_TOOL_ARGS');
    }
  }
}

function parsePositiveNumber(val, fieldName, { min = 0, max = 100000000 } = {}) {
  const num = Number(val);
  if (!Number.isFinite(num) || num < min || num > max) {
    throw createOpToolError(400, `"${fieldName}" must be a valid number between ${min} and ${max}.`, 'INVALID_TOOL_ARGS');
  }
  return toMoney(num);
}

function parseIsoDate(val, fieldName) {
  if (val === undefined || val === null || val === '') return undefined;
  const s = String(val).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(new Date(`${s}T00:00:00.000Z`).getTime())) {
    throw createOpToolError(400, `"${fieldName}" must be a valid YYYY-MM-DD date.`, 'INVALID_TOOL_ARGS');
  }
  return s;
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function resolveExactStaff({ staffId, employeeId, search }) {
  if (staffId) {
    const byId = await Staff.findOne({ _id: String(staffId).trim(), isRemoved: { $ne: true } })
      .select('name employeeId email phone department role jobType monthlySalary salaryStatus joiningDate salaryRevisions advances updatedAt')
      .lean();
    return byId ? { status: 'FOUND', staff: byId } : { status: 'NOT_FOUND' };
  }
  if (employeeId) {
    const byEmp = await Staff.findOne({
      employeeId: new RegExp(`^${escapeRegex(String(employeeId).trim())}$`, 'i'),
      isRemoved: { $ne: true },
    })
      .select('name employeeId email phone department role jobType monthlySalary salaryStatus joiningDate salaryRevisions advances updatedAt')
      .lean();
    return byEmp ? { status: 'FOUND', staff: byEmp } : { status: 'NOT_FOUND' };
  }
  const q = cleanStr(search, 60);
  if (!q) return { status: 'NOT_FOUND' };
  const rx = new RegExp(escapeRegex(q), 'i');
  const matches = await Staff.find({
    isRemoved: { $ne: true },
    $or: [{ name: rx }, { employeeId: rx }, { email: rx }, { phone: rx }],
  })
    .select('name employeeId email phone department role jobType monthlySalary salaryStatus joiningDate salaryRevisions advances updatedAt')
    .limit(10)
    .lean();

  if (matches.length === 0) return { status: 'NOT_FOUND' };
  if (matches.length === 1) return { status: 'FOUND', staff: matches[0] };

  const exactName = matches.filter((m) => String(m.name || '').toLowerCase() === q.toLowerCase());
  if (exactName.length === 1) return { status: 'FOUND', staff: exactName[0] };

  return {
    status: 'AMBIGUOUS',
    matches: matches.map((m) => ({
      staffId: String(m._id),
      employeeId: m.employeeId,
      name: m.name,
      department: m.department,
      monthlySalary: toMoney(m.monthlySalary || 0),
    })),
  };
}

async function resolveExactClient({ clientId, search }) {
  if (clientId) {
    const byId = await Client.findById(String(clientId).trim()).lean();
    return byId ? { status: 'FOUND', client: byId } : { status: 'NOT_FOUND' };
  }
  const q = cleanStr(search, 60);
  if (!q) return { status: 'NOT_FOUND' };
  const rx = new RegExp(escapeRegex(q), 'i');
  const matches = await Client.find({
    $or: [{ name: rx }, { email: rx }, { phone: rx }],
  })
    .limit(10)
    .lean();

  if (matches.length === 0) return { status: 'NOT_FOUND' };
  if (matches.length === 1) return { status: 'FOUND', client: matches[0] };

  const exactName = matches.filter((m) => String(m.name || '').toLowerCase() === q.toLowerCase());
  if (exactName.length === 1) return { status: 'FOUND', client: exactName[0] };

  return {
    status: 'AMBIGUOUS',
    matches: matches.map((m) => ({
      clientId: String(m._id),
      name: m.name,
      department: m.department,
      status: m.status,
      totalPrice: toMoney(m.totalPrice || 0),
      pendingAmount: toMoney(m.pendingAmount || 0),
    })),
  };
}

const OPERATION_TOOL_DEFINITIONS = [
  // ======================== EMPLOYEES & PAYROLL ========================
  {
    name: 'searchEmployees',
    description: 'Read-only search of RizeWorld employees by name, employeeId, department, or role.',
    requiredPermissions: ['staffDetail', 'salarySheet'],
    declaration: {
      name: 'searchEmployees',
      description: 'Search active employees by name, employeeId (e.g. RW-1001), department, or role.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          query: { type: SchemaType.STRING, description: 'Optional search string for name, employeeId, or role.' },
          department: { type: SchemaType.STRING, description: 'Optional department filter.' },
          limit: { type: SchemaType.INTEGER, description: 'Max employees to return (1-20, default 10).' },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['query', 'department', 'limit'], 'searchEmployees');
      const limit = args.limit === undefined ? 10 : Math.min(20, Math.max(1, Math.round(Number(args.limit) || 10)));
      return {
        query: args.query ? cleanStr(args.query, 60) : '',
        department: args.department ? cleanStr(args.department, 40) : '',
        limit,
      };
    },
    async execute({ query, department, limit }) {
      const filter = { isRemoved: { $ne: true } };
      if (department) filter.department = new RegExp(escapeRegex(department), 'i');
      if (query) {
        const rx = new RegExp(escapeRegex(query), 'i');
        filter.$or = [{ name: rx }, { employeeId: rx }, { role: rx }, { department: rx }];
      }
      const list = await Staff.find(filter)
        .select('name employeeId department role jobType monthlySalary salaryStatus joiningDate')
        .limit(limit)
        .lean();
      return {
        count: list.length,
        employees: list.map((s) => ({
          staffId: String(s._id),
          employeeId: s.employeeId || '',
          name: s.name,
          department: s.department,
          role: s.role,
          jobType: s.jobType,
          monthlySalary: toMoney(s.monthlySalary || 0),
          salaryStatus: s.salaryStatus || 'Pending',
        })),
      };
    },
  },
  {
    name: 'getEmployeeDetails',
    description: 'Read-only lookup of a specific employee including current salary, advances, and department.',
    requiredPermissions: ['staffDetail', 'salarySheet'],
    declaration: {
      name: 'getEmployeeDetails',
      description: 'Get full details of one employee by staffId, employeeId, or name/search.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          staffId: { type: SchemaType.STRING, description: 'Mongo staff ID if known.' },
          employeeId: { type: SchemaType.STRING, description: 'Employee ID like RW-1001 if known.' },
          search: { type: SchemaType.STRING, description: 'Employee name, email, or phone.' },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['staffId', 'employeeId', 'search'], 'getEmployeeDetails');
      if (!args.staffId && !args.employeeId && !args.search) {
        throw createOpToolError(400, 'Provide staffId, employeeId, or search to look up an employee.', 'INVALID_TOOL_ARGS');
      }
      return args;
    },
    async execute(args) {
      const resolved = await resolveExactStaff(args);
      if (resolved.status === 'NOT_FOUND') return { status: 'NOT_FOUND', message: 'No matching active employee found.' };
      if (resolved.status === 'AMBIGUOUS') return { status: 'AMBIGUOUS', matches: resolved.matches };
      const s = resolved.staff;
      const pendingAdvances = (s.advances || []).filter((a) => a.status === 'Pending');
      return {
        status: 'FOUND',
        employee: {
          staffId: String(s._id),
          employeeId: s.employeeId,
          name: s.name,
          department: s.department,
          role: s.role,
          jobType: s.jobType,
          monthlySalary: toMoney(s.monthlySalary || 0),
          salaryStatus: s.salaryStatus,
          pendingAdvanceCount: pendingAdvances.length,
          pendingAdvanceTotal: toMoney(pendingAdvances.reduce((sum, a) => sum + Number(a.amount || 0), 0)),
        },
      };
    },
  },
  {
    name: 'getSalarySheetSummary',
    description: 'Read-only monthly payroll summary for a given month (e.g. "December 2026").',
    requiredPermissions: ['salarySheet'],
    declaration: {
      name: 'getSalarySheetSummary',
      description: 'Get monthly salary sheet summary including total payable/earned salaries.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          month: { type: SchemaType.STRING, description: 'Month string like "December 2026". Defaults to current cycle.' },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['month'], 'getSalarySheetSummary');
      return { month: args.month ? cleanStr(args.month, 30) : salaryService.getCurrentSalaryCycleMonth() };
    },
    async execute({ month }) {
      const sheet = await salaryService.getSalarySheetData(month);
      const rows = Array.isArray(sheet?.staff) ? sheet.staff : Array.isArray(sheet) ? sheet : [];
      return {
        month,
        employeeCount: rows.length,
        employees: rows.slice(0, 20).map((r) => ({
          employeeId: r.employeeId,
          name: r.name,
          baseSalary: toMoney(r.monthlySalary || 0),
          earnedSalary: toMoney(r.earnedSalary ?? r.monthlySalary ?? 0),
          payoutSalary: toMoney(r.payoutSalary ?? r.earnedSalary ?? r.monthlySalary ?? 0),
          salaryStatus: r.salaryStatus || 'Pending',
        })),
      };
    },
  },
  {
    name: 'proposeCreateEmployee',
    description: 'Prepare a confirmation preview to add a new employee in the Staff module. Requires UI confirmation.',
    requiredPermissions: ['staffDetail'],
    declaration: {
      name: 'proposeCreateEmployee',
      description: 'Propose creating a new employee record. Requires name, phone, email, monthlySalary, department, and jobType.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          name: { type: SchemaType.STRING, description: 'Full name of the employee.' },
          phone: { type: SchemaType.STRING, description: 'Phone number.' },
          email: { type: SchemaType.STRING, description: 'Email address.' },
          monthlySalary: { type: SchemaType.NUMBER, description: 'Monthly salary in INR.' },
          department: { type: SchemaType.STRING, description: 'Department name.' },
          jobType: { type: SchemaType.STRING, description: "'Permanent', 'Intern', or 'Part-time'." },
          role: { type: SchemaType.STRING, description: 'Optional job role.' },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['name', 'phone', 'email', 'monthlySalary', 'department', 'jobType', 'role'], 'proposeCreateEmployee');
      return args;
    },
    async execute(args, actor) {
      const missing = [];
      if (!cleanStr(args.name)) missing.push('name');
      if (!cleanStr(args.phone)) missing.push('phone');
      if (!cleanStr(args.email)) missing.push('email');
      if (args.monthlySalary === undefined || Number.isNaN(Number(args.monthlySalary))) missing.push('monthlySalary');
      if (!cleanStr(args.department)) missing.push('department');
      if (!['Permanent', 'Intern', 'Part-time'].includes(cleanStr(args.jobType))) missing.push('jobType (Permanent, Intern, or Part-time)');
      if (missing.length > 0) {
        return {
          status: 'MISSING_FIELDS',
          missingFields: missing,
          message: `Please provide the missing employee fields: ${missing.join(', ')}.`,
        };
      }

      const email = cleanStr(args.email, 100).toLowerCase();
      const dup = await Staff.findOne({ email }).select('_id name').lean();
      if (dup) {
        throw createOpToolError(409, `An employee with email "${email}" already exists.`, 'DUPLICATE_EMPLOYEE');
      }

      const payload = {
        name: cleanStr(args.name, 80),
        phone: cleanStr(args.phone, 20),
        email,
        monthlySalary: parsePositiveNumber(args.monthlySalary, 'monthlySalary', { min: 1 }),
        department: cleanStr(args.department, 50),
        jobType: cleanStr(args.jobType, 20),
        role: cleanStr(args.role || 'Other', 50),
        password: crypto.randomBytes(12).toString('base64url'),
      };

      const pending = createPendingConfirmation({
        userId: actor.userId,
        operation: CONFIRMABLE_OPERATIONS.EMP_CREATE,
        requiredPermissions: ['staffDetail'],
        validatedPayload: payload,
        preview: {
          operation: CONFIRMABLE_OPERATIONS.EMP_CREATE,
          title: 'Confirm New Employee Creation',
          confirmLabel: 'Confirm Create Employee',
          changes: [
            { field: 'Name', proposedValue: payload.name },
            { field: 'Department', proposedValue: payload.department },
            { field: 'Job Type', proposedValue: payload.jobType },
            { field: 'Monthly Salary', proposedValue: `₹${payload.monthlySalary.toLocaleString('en-IN')}` },
            { field: 'Email', proposedValue: payload.email },
          ],
        },
      });

      return { status: 'PENDING_CONFIRMATION', operation: CONFIRMABLE_OPERATIONS.EMP_CREATE, __pendingConfirmation: pending };
    },
  },
  {
    name: 'proposeUpdateEmployeeSalary',
    description: 'Prepare a confirmation preview to update an employee monthly salary. Never executes directly.',
    requiredPermissions: ['salarySheet', 'staffDetail'],
    declaration: {
      name: 'proposeUpdateEmployeeSalary',
      description: 'Propose updating an employee monthlySalary. Fetches current salary and requires UI confirmation.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          staffId: { type: SchemaType.STRING, description: 'Mongo staff ID if known.' },
          employeeId: { type: SchemaType.STRING, description: 'Employee ID like RW-1001 if known.' },
          search: { type: SchemaType.STRING, description: 'Employee name, email, or phone.' },
          newSalary: { type: SchemaType.NUMBER, description: 'Proposed new monthly salary in INR.' },
          effectiveDate: { type: SchemaType.STRING, description: 'Optional YYYY-MM-DD effective date.' },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['staffId', 'employeeId', 'search', 'newSalary', 'effectiveDate'], 'proposeUpdateEmployeeSalary');
      if (!args.staffId && !args.employeeId && !args.search) {
        throw createOpToolError(400, 'Identify the employee using staffId, employeeId, or search.', 'INVALID_TOOL_ARGS');
      }
      const newSalary = parsePositiveNumber(args.newSalary, 'newSalary', { min: 1 });
      const effectiveDate = parseIsoDate(args.effectiveDate, 'effectiveDate');
      return { staffId: args.staffId, employeeId: args.employeeId, search: args.search, newSalary, effectiveDate };
    },
    async execute({ staffId, employeeId, search, newSalary, effectiveDate }, actor) {
      const resolved = await resolveExactStaff({ staffId, employeeId, search });
      if (resolved.status === 'NOT_FOUND') return { status: 'NOT_FOUND', message: 'No matching active employee found.' };
      if (resolved.status === 'AMBIGUOUS') return { status: 'AMBIGUOUS', matches: resolved.matches };

      const s = resolved.staff;
      const currentSalary = toMoney(s.monthlySalary || 0);
      const effDate = effectiveDate || new Date().toISOString().split('T')[0];

      const pending = createPendingConfirmation({
        userId: actor.userId,
        operation: CONFIRMABLE_OPERATIONS.EMP_UPDATE_SALARY,
        requiredPermissions: ['salarySheet', 'staffDetail'],
        targetId: String(s._id),
        expectedUpdatedAt: s.updatedAt ? new Date(s.updatedAt).toISOString() : null,
        unicId: s.employeeId || null,
        validatedPayload: {
          staffId: String(s._id),
          expectedSalary: currentSalary,
          newSalary,
          effectiveDate: effDate,
        },
        preview: {
          operation: CONFIRMABLE_OPERATIONS.EMP_UPDATE_SALARY,
          title: `Confirm Salary Update — ${s.name}`,
          confirmLabel: 'Confirm Change',
          changes: [
            { field: 'Employee', proposedValue: `${s.name} (${s.employeeId || 'Staff'})` },
            { field: 'Monthly Salary', currentValue: `₹${currentSalary.toLocaleString('en-IN')}`, proposedValue: `₹${newSalary.toLocaleString('en-IN')}` },
            { field: 'Effective Date', proposedValue: effDate },
          ],
        },
      });

      return {
        status: 'PENDING_CONFIRMATION',
        operation: CONFIRMABLE_OPERATIONS.EMP_UPDATE_SALARY,
        employeeName: s.name,
        currentSalary,
        newSalary,
        __pendingConfirmation: pending,
      };
    },
  },
  {
    name: 'proposeUpdateEmployee',
    description: 'Prepare a confirmation preview to update employee department, role, jobType, or phone.',
    requiredPermissions: ['staffDetail'],
    declaration: {
      name: 'proposeUpdateEmployee',
      description: 'Propose updating an employee profile (department, role, jobType, phone).',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          staffId: { type: SchemaType.STRING },
          employeeId: { type: SchemaType.STRING },
          search: { type: SchemaType.STRING },
          department: { type: SchemaType.STRING },
          role: { type: SchemaType.STRING },
          jobType: { type: SchemaType.STRING, description: "'Permanent', 'Intern', or 'Part-time'" },
          phone: { type: SchemaType.STRING },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['staffId', 'employeeId', 'search', 'department', 'role', 'jobType', 'phone'], 'proposeUpdateEmployee');
      if (!args.staffId && !args.employeeId && !args.search) {
        throw createOpToolError(400, 'Identify the employee using staffId, employeeId, or search.', 'INVALID_TOOL_ARGS');
      }
      return args;
    },
    async execute(args, actor) {
      const resolved = await resolveExactStaff(args);
      if (resolved.status === 'NOT_FOUND') return { status: 'NOT_FOUND', message: 'No matching active employee found.' };
      if (resolved.status === 'AMBIGUOUS') return { status: 'AMBIGUOUS', matches: resolved.matches };
      const s = resolved.staff;

      const updates = {};
      const changes = [];
      if (args.department) {
        updates.department = cleanStr(args.department, 50);
        changes.push({ field: 'Department', currentValue: s.department, proposedValue: updates.department });
      }
      if (args.role) {
        updates.role = cleanStr(args.role, 50);
        changes.push({ field: 'Role', currentValue: s.role, proposedValue: updates.role });
      }
      if (args.jobType) {
        const jt = cleanStr(args.jobType, 20);
        if (!['Permanent', 'Intern', 'Part-time'].includes(jt)) {
          throw createOpToolError(400, 'jobType must be Permanent, Intern, or Part-time.', 'INVALID_TOOL_ARGS');
        }
        updates.jobType = jt;
        changes.push({ field: 'Job Type', currentValue: s.jobType, proposedValue: updates.jobType });
      }
      if (args.phone) {
        updates.phone = cleanStr(args.phone, 20);
        changes.push({ field: 'Phone', currentValue: s.phone, proposedValue: updates.phone });
      }
      if (changes.length === 0) {
        throw createOpToolError(400, 'Specify at least one field to update.', 'INVALID_TOOL_ARGS');
      }

      const pending = createPendingConfirmation({
        userId: actor.userId,
        operation: CONFIRMABLE_OPERATIONS.EMP_UPDATE,
        requiredPermissions: ['staffDetail'],
        targetId: String(s._id),
        expectedUpdatedAt: s.updatedAt ? new Date(s.updatedAt).toISOString() : null,
        unicId: s.employeeId || null,
        validatedPayload: { staffId: String(s._id), updates },
        preview: {
          operation: CONFIRMABLE_OPERATIONS.EMP_UPDATE,
          title: `Confirm Employee Update — ${s.name}`,
          confirmLabel: 'Confirm Update',
          changes,
        },
      });
      return { status: 'PENDING_CONFIRMATION', operation: CONFIRMABLE_OPERATIONS.EMP_UPDATE, __pendingConfirmation: pending };
    },
  },
  {
    name: 'proposeAddEmployeeAdvance',
    description: 'Prepare a confirmation preview to record a salary advance for an employee.',
    requiredPermissions: ['salarySheet', 'staffDetail'],
    declaration: {
      name: 'proposeAddEmployeeAdvance',
      description: 'Propose adding a salary advance for an employee.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          staffId: { type: SchemaType.STRING },
          employeeId: { type: SchemaType.STRING },
          search: { type: SchemaType.STRING },
          amount: { type: SchemaType.NUMBER },
          reason: { type: SchemaType.STRING },
          mode: { type: SchemaType.STRING, description: "'cash' or 'online'" },
          method: { type: SchemaType.STRING, description: "'phonepe', 'paytm', 'google_pay', 'bank_transfer', or 'cash'" },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['staffId', 'employeeId', 'search', 'amount', 'reason', 'mode', 'method'], 'proposeAddEmployeeAdvance');
      if (!args.staffId && !args.employeeId && !args.search) {
        throw createOpToolError(400, 'Identify the employee first.', 'INVALID_TOOL_ARGS');
      }
      return {
        ...args,
        amount: parsePositiveNumber(args.amount, 'amount', { min: 1 }),
      };
    },
    async execute(args, actor) {
      const resolved = await resolveExactStaff(args);
      if (resolved.status === 'NOT_FOUND') return { status: 'NOT_FOUND', message: 'No matching active employee found.' };
      if (resolved.status === 'AMBIGUOUS') return { status: 'AMBIGUOUS', matches: resolved.matches };
      const s = resolved.staff;
      const mode = args.mode === 'cash' ? 'cash' : 'online';
      const method = ['phonepe', 'paytm', 'google_pay', 'bank_transfer', 'cash'].includes(args.method)
        ? args.method
        : mode === 'cash'
          ? 'cash'
          : 'bank_transfer';

      const pending = createPendingConfirmation({
        userId: actor.userId,
        operation: CONFIRMABLE_OPERATIONS.EMP_ADD_ADVANCE,
        requiredPermissions: ['salarySheet', 'staffDetail'],
        targetId: String(s._id),
        expectedUpdatedAt: s.updatedAt ? new Date(s.updatedAt).toISOString() : null,
        unicId: s.employeeId || null,
        validatedPayload: {
          staffId: String(s._id),
          amount: args.amount,
          reason: cleanStr(args.reason || 'Salary Advance', 120),
          mode,
          method,
        },
        preview: {
          operation: CONFIRMABLE_OPERATIONS.EMP_ADD_ADVANCE,
          title: `Confirm Salary Advance — ${s.name}`,
          confirmLabel: 'Confirm Advance',
          changes: [
            { field: 'Employee', proposedValue: s.name },
            { field: 'Advance Amount', proposedValue: `₹${args.amount.toLocaleString('en-IN')}` },
            { field: 'Mode / Method', proposedValue: `${mode} (${method})` },
          ],
        },
      });
      return { status: 'PENDING_CONFIRMATION', operation: CONFIRMABLE_OPERATIONS.EMP_ADD_ADVANCE, __pendingConfirmation: pending };
    },
  },
  {
    name: 'proposeMarkEmployeeAttendance',
    description: 'Prepare a confirmation preview to mark or update an employee attendance status (Present, Absent, Half-Day, On Leave) for a date (defaults to today). Use this when admin asks to mark attendance or clock in an employee.',
    requiredPermissions: ['staffDetail', 'salarySheet'],
    declaration: {
      name: 'proposeMarkEmployeeAttendance',
      description: 'Propose marking employee attendance (Present, Absent, Half-Day, On Leave) for today or a specific YYYY-MM-DD date.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          staffId: { type: SchemaType.STRING },
          employeeId: { type: SchemaType.STRING },
          search: { type: SchemaType.STRING },
          status: { type: SchemaType.STRING, description: "'Present', 'Absent', 'Half-Day', or 'On Leave'" },
          date: { type: SchemaType.STRING, description: 'Optional YYYY-MM-DD date. Defaults to today.' },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['staffId', 'employeeId', 'search', 'status', 'date'], 'proposeMarkEmployeeAttendance');
      if (!args.staffId && !args.employeeId && !args.search) {
        throw createOpToolError(400, 'Identify the employee using staffId, employeeId, or search.', 'INVALID_TOOL_ARGS');
      }
      const allowedStatuses = ['Present', 'Absent', 'Half-Day', 'On Leave'];
      const status = cleanStr(args.status || 'Present', 20);
      if (!allowedStatuses.includes(status)) {
        throw createOpToolError(400, `status must be one of: ${allowedStatuses.join(', ')}.`, 'INVALID_TOOL_ARGS');
      }
      const date = parseIsoDate(args.date, 'date') || new Date().toISOString().split('T')[0];
      return { staffId: args.staffId, employeeId: args.employeeId, search: args.search, status, date };
    },
    async execute({ staffId, employeeId, search, status, date }, actor) {
      const resolved = await resolveExactStaff({ staffId, employeeId, search });
      if (resolved.status === 'NOT_FOUND') return { status: 'NOT_FOUND', message: 'No matching active employee found.' };
      if (resolved.status === 'AMBIGUOUS') return { status: 'AMBIGUOUS', matches: resolved.matches };
      const s = resolved.staff;

      const pending = createPendingConfirmation({
        userId: actor.userId,
        operation: CONFIRMABLE_OPERATIONS.EMP_MARK_ATTENDANCE,
        requiredPermissions: ['staffDetail', 'salarySheet'],
        targetId: String(s._id),
        expectedUpdatedAt: s.updatedAt ? new Date(s.updatedAt).toISOString() : null,
        unicId: s.employeeId || null,
        validatedPayload: {
          staffId: String(s._id),
          status,
          date,
        },
        preview: {
          operation: CONFIRMABLE_OPERATIONS.EMP_MARK_ATTENDANCE,
          title: `Confirm Attendance — ${s.name}`,
          confirmLabel: 'Confirm Attendance',
          changes: [
            { field: 'Employee', proposedValue: `${s.name} (${s.employeeId || 'Staff'})` },
            { field: 'Attendance Status', proposedValue: status },
            { field: 'Date', proposedValue: date },
          ],
        },
      });
      return { status: 'PENDING_CONFIRMATION', operation: CONFIRMABLE_OPERATIONS.EMP_MARK_ATTENDANCE, __pendingConfirmation: pending };
    },
  },
  {
    name: 'proposeClockInEmployee',
    description: 'Prepare a confirmation preview to clock in an employee using the existing staff clock-in system.',
    requiredPermissions: ['staffDetail', 'todayWork'],
    declaration: {
      name: 'proposeClockInEmployee',
      description: 'Propose clocking in an employee (uses existing clockInStaff logic). Optional clockInTime in HH:MM.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          staffId: { type: SchemaType.STRING },
          employeeId: { type: SchemaType.STRING },
          search: { type: SchemaType.STRING },
          clockInTime: { type: SchemaType.STRING, description: 'Optional 24h HH:MM time (e.g. "09:30"). Defaults to current time.' },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['staffId', 'employeeId', 'search', 'clockInTime'], 'proposeClockInEmployee');
      if (!args.staffId && !args.employeeId && !args.search) {
        throw createOpToolError(400, 'Identify the employee using staffId, employeeId, or search.', 'INVALID_TOOL_ARGS');
      }
      return {
        staffId: args.staffId,
        employeeId: args.employeeId,
        search: args.search,
        clockInTime: args.clockInTime ? cleanStr(args.clockInTime, 20) : '',
      };
    },
    async execute({ staffId, employeeId, search, clockInTime }, actor) {
      const resolved = await resolveExactStaff({ staffId, employeeId, search });
      if (resolved.status === 'NOT_FOUND') return { status: 'NOT_FOUND', message: 'No matching active employee found.' };
      if (resolved.status === 'AMBIGUOUS') return { status: 'AMBIGUOUS', matches: resolved.matches };
      const s = resolved.staff;

      const pending = createPendingConfirmation({
        userId: actor.userId,
        operation: CONFIRMABLE_OPERATIONS.EMP_CLOCK_IN,
        requiredPermissions: ['staffDetail', 'todayWork'],
        targetId: String(s._id),
        expectedUpdatedAt: s.updatedAt ? new Date(s.updatedAt).toISOString() : null,
        unicId: s.employeeId || null,
        validatedPayload: { staffId: String(s._id), clockInTime },
        preview: {
          operation: CONFIRMABLE_OPERATIONS.EMP_CLOCK_IN,
          title: `Confirm Clock-In — ${s.name}`,
          confirmLabel: 'Confirm Clock-In',
          changes: [
            { field: 'Employee', proposedValue: `${s.name} (${s.employeeId || 'Staff'})` },
            { field: 'Action', proposedValue: 'Clock In' },
            { field: 'Time', proposedValue: clockInTime || 'Current Time' },
          ],
        },
      });
      return { status: 'PENDING_CONFIRMATION', operation: CONFIRMABLE_OPERATIONS.EMP_CLOCK_IN, __pendingConfirmation: pending };
    },
  },
  {
    name: 'proposeClockOutEmployee',
    description: 'Prepare a confirmation preview to clock out an employee using the existing staff clock-out system.',
    requiredPermissions: ['staffDetail', 'todayWork'],
    declaration: {
      name: 'proposeClockOutEmployee',
      description: 'Propose clocking out an employee (uses existing clockOutStaff logic). Optional clockOutTime in HH:MM.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          staffId: { type: SchemaType.STRING },
          employeeId: { type: SchemaType.STRING },
          search: { type: SchemaType.STRING },
          clockOutTime: { type: SchemaType.STRING, description: 'Optional 24h HH:MM time (e.g. "18:30"). Defaults to current time.' },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['staffId', 'employeeId', 'search', 'clockOutTime'], 'proposeClockOutEmployee');
      if (!args.staffId && !args.employeeId && !args.search) {
        throw createOpToolError(400, 'Identify the employee using staffId, employeeId, or search.', 'INVALID_TOOL_ARGS');
      }
      return {
        staffId: args.staffId,
        employeeId: args.employeeId,
        search: args.search,
        clockOutTime: args.clockOutTime ? cleanStr(args.clockOutTime, 20) : '',
      };
    },
    async execute({ staffId, employeeId, search, clockOutTime }, actor) {
      const resolved = await resolveExactStaff({ staffId, employeeId, search });
      if (resolved.status === 'NOT_FOUND') return { status: 'NOT_FOUND', message: 'No matching active employee found.' };
      if (resolved.status === 'AMBIGUOUS') return { status: 'AMBIGUOUS', matches: resolved.matches };
      const s = resolved.staff;

      const pending = createPendingConfirmation({
        userId: actor.userId,
        operation: CONFIRMABLE_OPERATIONS.EMP_CLOCK_OUT,
        requiredPermissions: ['staffDetail', 'todayWork'],
        targetId: String(s._id),
        expectedUpdatedAt: s.updatedAt ? new Date(s.updatedAt).toISOString() : null,
        unicId: s.employeeId || null,
        validatedPayload: { staffId: String(s._id), clockOutTime },
        preview: {
          operation: CONFIRMABLE_OPERATIONS.EMP_CLOCK_OUT,
          title: `Confirm Clock-Out — ${s.name}`,
          confirmLabel: 'Confirm Clock-Out',
          changes: [
            { field: 'Employee', proposedValue: `${s.name} (${s.employeeId || 'Staff'})` },
            { field: 'Action', proposedValue: 'Clock Out' },
            { field: 'Time', proposedValue: clockOutTime || 'Current Time' },
          ],
        },
      });
      return { status: 'PENDING_CONFIRMATION', operation: CONFIRMABLE_OPERATIONS.EMP_CLOCK_OUT, __pendingConfirmation: pending };
    },
  },
  {
    name: 'proposeDeleteEmployee',
    description: 'Prepare a confirmation preview to soft-remove an employee. Requires UI confirmation.',
    requiredPermissions: ['staffDetail'],
    declaration: {
      name: 'proposeDeleteEmployee',
      description: 'Propose removing an employee (soft-delete to Removed Employees).',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          staffId: { type: SchemaType.STRING },
          employeeId: { type: SchemaType.STRING },
          search: { type: SchemaType.STRING },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['staffId', 'employeeId', 'search'], 'proposeDeleteEmployee');
      if (!args.staffId && !args.employeeId && !args.search) {
        throw createOpToolError(400, 'Provide staffId, employeeId, or search.', 'INVALID_TOOL_ARGS');
      }
      return args;
    },
    async execute(args, actor) {
      const resolved = await resolveExactStaff(args);
      if (resolved.status === 'NOT_FOUND') return { status: 'NOT_FOUND', message: 'No matching active employee found.' };
      if (resolved.status === 'AMBIGUOUS') return { status: 'AMBIGUOUS', matches: resolved.matches };
      const s = resolved.staff;

      const pending = createPendingConfirmation({
        userId: actor.userId,
        operation: CONFIRMABLE_OPERATIONS.EMP_DELETE,
        requiredPermissions: ['staffDetail'],
        targetId: String(s._id),
        expectedUpdatedAt: s.updatedAt ? new Date(s.updatedAt).toISOString() : null,
        unicId: s.employeeId || null,
        validatedPayload: { staffId: String(s._id) },
        preview: {
          operation: CONFIRMABLE_OPERATIONS.EMP_DELETE,
          title: `Confirm Remove Employee — ${s.name}`,
          confirmLabel: 'Confirm Remove',
          warning: 'This will deactivate the employee and move them to Removed Employees.',
          changes: [
            { field: 'Employee', currentValue: `${s.name} (${s.employeeId || ''})`, proposedValue: 'REMOVED' },
          ],
        },
      });
      return { status: 'PENDING_CONFIRMATION', operation: CONFIRMABLE_OPERATIONS.EMP_DELETE, __pendingConfirmation: pending };
    },
  },

  // ======================== CLIENTS, PROJECTS & PAYMENTS ========================
  {
    name: 'getClientDetails',
    description: 'Read-only detailed lookup of a client including package, billing, pending amount, and tasks.',
    requiredPermissions: ['clients'],
    declaration: {
      name: 'getClientDetails',
      description: 'Get full details of one client by clientId or name/email/phone.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          clientId: { type: SchemaType.STRING },
          search: { type: SchemaType.STRING },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['clientId', 'search'], 'getClientDetails');
      if (!args.clientId && !args.search) {
        throw createOpToolError(400, 'Provide clientId or search.', 'INVALID_TOOL_ARGS');
      }
      return args;
    },
    async execute(args) {
      const resolved = await resolveExactClient(args);
      if (resolved.status === 'NOT_FOUND') return { status: 'NOT_FOUND', message: 'No matching client found.' };
      if (resolved.status === 'AMBIGUOUS') return { status: 'AMBIGUOUS', matches: resolved.matches };
      const c = resolved.client;
      return {
        status: 'FOUND',
        client: {
          clientId: String(c._id),
          name: c.name,
          department: c.department,
          package: c.package || '',
          status: c.status,
          totalPrice: toMoney(c.totalPrice || 0),
          paidAmount: toMoney(c.paidAmount || 0),
          pendingAmount: toMoney(c.pendingAmount || 0),
          tasksCount: Array.isArray(c.tasks) ? c.tasks.length : 0,
          tasks: (c.tasks || []).slice(0, 15).map((t) => ({
            taskId: String(t._id),
            name: t.name,
            status: t.status,
            completed: t.completed,
            total: t.total,
          })),
        },
      };
    },
  },
  {
    name: 'proposeCreateClient',
    description: 'Prepare a confirmation preview to create a new client directly in the Clients module (NOT CRM leads).',
    requiredPermissions: ['clients'],
    declaration: {
      name: 'proposeCreateClient',
      description: 'Propose adding a new client directly in the Clients module. Requires name, phone, email, department, and totalAmount.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          name: { type: SchemaType.STRING },
          email: { type: SchemaType.STRING },
          phone: { type: SchemaType.STRING },
          department: { type: SchemaType.STRING },
          totalAmount: { type: SchemaType.NUMBER, description: 'Total package/project price in INR.' },
          package: { type: SchemaType.STRING },
          workDetail: { type: SchemaType.STRING },
          deadline: { type: SchemaType.STRING, description: 'Optional YYYY-MM-DD deadline.' },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['name', 'email', 'phone', 'department', 'totalAmount', 'package', 'workDetail', 'deadline'], 'proposeCreateClient');
      return args;
    },
    async execute(args, actor) {
      const missing = [];
      if (!cleanStr(args.name)) missing.push('name');
      if (!cleanStr(args.email)) missing.push('email');
      if (!cleanStr(args.phone)) missing.push('phone');
      if (!cleanStr(args.department)) missing.push('department');
      if (args.totalAmount === undefined || Number.isNaN(Number(args.totalAmount))) missing.push('totalAmount');
      if (missing.length > 0) {
        return {
          status: 'MISSING_FIELDS',
          missingFields: missing,
          message: `Please provide the missing client fields: ${missing.join(', ')}.`,
        };
      }

      const email = cleanStr(args.email, 100).toLowerCase();
      const dup = await Client.findOne({ email }).select('_id name').lean();
      if (dup) {
        throw createOpToolError(409, `A client with email "${email}" already exists.`, 'DUPLICATE_CLIENT');
      }

      const totalAmount = parsePositiveNumber(args.totalAmount, 'totalAmount', { min: 0 });
      const payload = {
        name: cleanStr(args.name, 80),
        email,
        phone: cleanStr(args.phone, 20),
        department: cleanStr(args.department, 60),
        totalAmount,
        package: cleanStr(args.package || '', 80),
        workDetail: cleanStr(args.workDetail || '', 500),
        deadline: parseIsoDate(args.deadline, 'deadline') || null,
      };

      const pending = createPendingConfirmation({
        userId: actor.userId,
        operation: CONFIRMABLE_OPERATIONS.CLIENT_CREATE,
        requiredPermissions: ['clients'],
        validatedPayload: payload,
        preview: {
          operation: CONFIRMABLE_OPERATIONS.CLIENT_CREATE,
          title: `Confirm New Client — ${payload.name}`,
          confirmLabel: 'Confirm Create Client',
          changes: [
            { field: 'Client Name', proposedValue: payload.name },
            { field: 'Department', proposedValue: payload.department },
            { field: 'Total Amount', proposedValue: `₹${totalAmount.toLocaleString('en-IN')}` },
            { field: 'Email', proposedValue: payload.email },
          ],
        },
      });
      return { status: 'PENDING_CONFIRMATION', operation: CONFIRMABLE_OPERATIONS.CLIENT_CREATE, __pendingConfirmation: pending };
    },
  },
  {
    name: 'proposeUpdateClient',
    description: 'Prepare a confirmation preview to update client status, totalAmount (updates pendingAmount), package, or workDetail.',
    requiredPermissions: ['clients'],
    declaration: {
      name: 'proposeUpdateClient',
      description: 'Propose updating an existing client record (status, totalAmount, department, package, workDetail, phone).',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          clientId: { type: SchemaType.STRING },
          search: { type: SchemaType.STRING },
          status: { type: SchemaType.STRING, description: "'Pending', 'In Progress', 'Present', 'On Hold', or 'Completed'" },
          totalAmount: { type: SchemaType.NUMBER },
          department: { type: SchemaType.STRING },
          package: { type: SchemaType.STRING },
          workDetail: { type: SchemaType.STRING },
          phone: { type: SchemaType.STRING },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['clientId', 'search', 'status', 'totalAmount', 'department', 'package', 'workDetail', 'phone'], 'proposeUpdateClient');
      if (!args.clientId && !args.search) {
        throw createOpToolError(400, 'Identify the client using clientId or search.', 'INVALID_TOOL_ARGS');
      }
      return args;
    },
    async execute(args, actor) {
      const resolved = await resolveExactClient(args);
      if (resolved.status === 'NOT_FOUND') return { status: 'NOT_FOUND', message: 'No matching client found.' };
      if (resolved.status === 'AMBIGUOUS') return { status: 'AMBIGUOUS', matches: resolved.matches };
      const c = resolved.client;

      const updates = {};
      const changes = [];
      if (args.status) {
        const st = cleanStr(args.status, 30);
        if (!['Pending', 'In Progress', 'Present', 'On Hold', 'Completed'].includes(st)) {
          throw createOpToolError(400, 'Invalid client status.', 'INVALID_TOOL_ARGS');
        }
        updates.status = st;
        changes.push({ field: 'Status', currentValue: c.status, proposedValue: st });
      }
      if (args.totalAmount !== undefined) {
        const nextTotal = parsePositiveNumber(args.totalAmount, 'totalAmount', { min: 0 });
        const balances = clientAccountService.computeInitialBalances(nextTotal, c.paidAmount || 0);
        updates.totalAmount = balances.totalAmount;
        changes.push({
          field: 'Total Amount',
          currentValue: `₹${toMoney(c.totalPrice || 0).toLocaleString('en-IN')}`,
          proposedValue: `₹${balances.totalAmount.toLocaleString('en-IN')} (Pending: ₹${balances.pendingAmount.toLocaleString('en-IN')})`,
        });
      }
      if (args.department) {
        updates.department = cleanStr(args.department, 60);
        changes.push({ field: 'Department', currentValue: c.department, proposedValue: updates.department });
      }
      if (args.package !== undefined) {
        updates.package = cleanStr(args.package, 80);
        changes.push({ field: 'Package', currentValue: c.package || 'None', proposedValue: updates.package });
      }
      if (args.workDetail !== undefined) {
        updates.workDetail = cleanStr(args.workDetail, 500);
        changes.push({ field: 'Work Detail', proposedValue: updates.workDetail });
      }
      if (args.phone) {
        updates.phone = cleanStr(args.phone, 20);
        changes.push({ field: 'Phone', currentValue: c.phone, proposedValue: updates.phone });
      }
      if (changes.length === 0) {
        throw createOpToolError(400, 'Specify at least one client field to update.', 'INVALID_TOOL_ARGS');
      }

      const pending = createPendingConfirmation({
        userId: actor.userId,
        operation: CONFIRMABLE_OPERATIONS.CLIENT_UPDATE,
        requiredPermissions: ['clients'],
        targetId: String(c._id),
        expectedUpdatedAt: c.updatedAt ? new Date(c.updatedAt).toISOString() : null,
        validatedPayload: { clientId: String(c._id), updates },
        preview: {
          operation: CONFIRMABLE_OPERATIONS.CLIENT_UPDATE,
          title: `Confirm Client Update — ${c.name}`,
          confirmLabel: 'Confirm Change',
          changes,
        },
      });
      return { status: 'PENDING_CONFIRMATION', operation: CONFIRMABLE_OPERATIONS.CLIENT_UPDATE, __pendingConfirmation: pending };
    },
  },
  {
    name: 'proposeRecordClientPayment',
    description: 'Prepare a confirmation preview to record a payment received from a client.',
    requiredPermissions: ['clients'],
    declaration: {
      name: 'proposeRecordClientPayment',
      description: 'Propose recording a client payment (updates paidAmount, pendingAmount, and ledger transaction).',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          clientId: { type: SchemaType.STRING },
          search: { type: SchemaType.STRING },
          amount: { type: SchemaType.NUMBER },
          mode: { type: SchemaType.STRING, description: "'Online', 'Cash', or 'Cheque'" },
          utr: { type: SchemaType.STRING, description: 'Optional UTR/reference for online payments.' },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['clientId', 'search', 'amount', 'mode', 'utr'], 'proposeRecordClientPayment');
      if (!args.clientId && !args.search) {
        throw createOpToolError(400, 'Identify the client using clientId or search.', 'INVALID_TOOL_ARGS');
      }
      return { ...args, amount: parsePositiveNumber(args.amount, 'amount', { min: 1 }) };
    },
    async execute(args, actor) {
      const resolved = await resolveExactClient(args);
      if (resolved.status === 'NOT_FOUND') return { status: 'NOT_FOUND', message: 'No matching client found.' };
      if (resolved.status === 'AMBIGUOUS') return { status: 'AMBIGUOUS', matches: resolved.matches };
      const c = resolved.client;

      const currentPending = toMoney(c.pendingAmount || 0);
      const newPending = Math.max(0, toMoney(currentPending - args.amount));
      const mode = ['Online', 'Cash', 'Cheque'].includes(args.mode) ? args.mode : 'Online';

      const pending = createPendingConfirmation({
        userId: actor.userId,
        operation: CONFIRMABLE_OPERATIONS.CLIENT_RECORD_PAYMENT,
        requiredPermissions: ['clients'],
        targetId: String(c._id),
        expectedUpdatedAt: c.updatedAt ? new Date(c.updatedAt).toISOString() : null,
        validatedPayload: {
          clientId: String(c._id),
          expectedPendingAmount: currentPending,
          amount: args.amount,
          mode,
          utr: args.utr ? cleanStr(args.utr, 40) : '',
        },
        preview: {
          operation: CONFIRMABLE_OPERATIONS.CLIENT_RECORD_PAYMENT,
          title: `Confirm Client Payment — ${c.name}`,
          confirmLabel: 'Confirm Payment',
          changes: [
            { field: 'Client', proposedValue: c.name },
            { field: 'Payment Amount', proposedValue: `₹${args.amount.toLocaleString('en-IN')} (${mode})` },
            { field: 'Pending Balance', currentValue: `₹${currentPending.toLocaleString('en-IN')}`, proposedValue: `₹${newPending.toLocaleString('en-IN')}` },
          ],
        },
      });
      return { status: 'PENDING_CONFIRMATION', operation: CONFIRMABLE_OPERATIONS.CLIENT_RECORD_PAYMENT, __pendingConfirmation: pending };
    },
  },
  {
    name: 'proposeUpdateClientTask',
    description: 'Prepare a confirmation preview to update a client project task status or completed count.',
    requiredPermissions: ['clients'],
    declaration: {
      name: 'proposeUpdateClientTask',
      description: 'Propose updating a client task status (Pending, In Progress, Completed) or completed count.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          clientId: { type: SchemaType.STRING },
          search: { type: SchemaType.STRING },
          taskName: { type: SchemaType.STRING },
          status: { type: SchemaType.STRING, description: "'Pending', 'In Progress', or 'Completed'" },
          completed: { type: SchemaType.INTEGER },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['clientId', 'search', 'taskName', 'status', 'completed'], 'proposeUpdateClientTask');
      if (!args.clientId && !args.search) throw createOpToolError(400, 'Identify the client.', 'INVALID_TOOL_ARGS');
      if (!cleanStr(args.taskName)) throw createOpToolError(400, 'Provide taskName.', 'INVALID_TOOL_ARGS');
      return args;
    },
    async execute(args, actor) {
      const resolved = await resolveExactClient(args);
      if (resolved.status === 'NOT_FOUND') return { status: 'NOT_FOUND', message: 'No matching client found.' };
      if (resolved.status === 'AMBIGUOUS') return { status: 'AMBIGUOUS', matches: resolved.matches };
      const c = resolved.client;

      const q = cleanStr(args.taskName, 80).toLowerCase();
      const task = (c.tasks || []).find((t) => String(t.name || '').toLowerCase().includes(q));
      if (!task) {
        return {
          status: 'NOT_FOUND',
          message: `No task matching "${args.taskName}" found for client ${c.name}.`,
        };
      }

      const nextStatus = args.status && ['Pending', 'In Progress', 'Completed'].includes(args.status)
        ? args.status
        : task.status;
      const nextCompleted = args.completed !== undefined
        ? Math.max(0, Math.min(Number(task.total || 0), Math.round(Number(args.completed))))
        : nextStatus === 'Completed'
          ? task.total
          : task.completed;

      const pending = createPendingConfirmation({
        userId: actor.userId,
        operation: CONFIRMABLE_OPERATIONS.CLIENT_UPDATE_TASK,
        requiredPermissions: ['clients'],
        targetId: String(c._id),
        expectedUpdatedAt: c.updatedAt ? new Date(c.updatedAt).toISOString() : null,
        validatedPayload: {
          clientId: String(c._id),
          taskId: String(task._id),
          status: nextStatus,
          completed: nextCompleted,
        },
        preview: {
          operation: CONFIRMABLE_OPERATIONS.CLIENT_UPDATE_TASK,
          title: `Confirm Task Update — ${c.name}`,
          confirmLabel: 'Confirm Task Update',
          changes: [
            { field: 'Task', proposedValue: task.name },
            { field: 'Status', currentValue: task.status, proposedValue: nextStatus },
            { field: 'Progress', currentValue: `${task.completed}/${task.total}`, proposedValue: `${nextCompleted}/${task.total}` },
          ],
        },
      });
      return { status: 'PENDING_CONFIRMATION', operation: CONFIRMABLE_OPERATIONS.CLIENT_UPDATE_TASK, __pendingConfirmation: pending };
    },
  },

  // ======================== WALLET & TRANSACTIONS ========================
  {
    name: 'proposeCreateTransaction',
    description: 'Prepare a confirmation preview to record an expense or income transaction in the Wallet ledger.',
    requiredPermissions: ['wallet'],
    declaration: {
      name: 'proposeCreateTransaction',
      description: 'Propose creating a new Wallet transaction (other_expenses, client_payment, salary, or advance_payment).',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          type: { type: SchemaType.STRING, description: "'other_expenses', 'client_payment', 'salary', or 'advance_payment'" },
          name: { type: SchemaType.STRING, description: 'Title/payee/description name.' },
          amount: { type: SchemaType.NUMBER },
          mode: { type: SchemaType.STRING, description: "'cash' or 'online'" },
          method: { type: SchemaType.STRING, description: "'phonepe', 'paytm', 'google_pay', 'bank_transfer', or 'cash'" },
          description: { type: SchemaType.STRING },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['type', 'name', 'amount', 'mode', 'method', 'description'], 'proposeCreateTransaction');
      return args;
    },
    async execute(args, actor) {
      const missing = [];
      if (!['other_expenses', 'client_payment', 'salary', 'advance_payment'].includes(args.type)) missing.push('type');
      if (!cleanStr(args.name)) missing.push('name');
      if (args.amount === undefined || Number.isNaN(Number(args.amount))) missing.push('amount');
      if (missing.length > 0) {
        return { status: 'MISSING_FIELDS', missingFields: missing, message: `Missing fields: ${missing.join(', ')}.` };
      }

      const amount = parsePositiveNumber(args.amount, 'amount', { min: 1 });
      const mode = args.mode === 'cash' ? 'cash' : 'online';
      const method = ['phonepe', 'paytm', 'google_pay', 'bank_transfer', 'cash'].includes(args.method)
        ? args.method
        : mode === 'cash'
          ? 'cash'
          : 'bank_transfer';

      const payload = {
        type: args.type,
        name: cleanStr(args.name, 80),
        amount,
        mode,
        method,
        description: cleanStr(args.description || '', 200),
      };

      const pending = createPendingConfirmation({
        userId: actor.userId,
        operation: CONFIRMABLE_OPERATIONS.TX_CREATE,
        requiredPermissions: ['wallet'],
        validatedPayload: payload,
        preview: {
          operation: CONFIRMABLE_OPERATIONS.TX_CREATE,
          title: 'Confirm New Wallet Transaction',
          confirmLabel: 'Confirm Transaction',
          changes: [
            { field: 'Type', proposedValue: payload.type },
            { field: 'Name', proposedValue: payload.name },
            { field: 'Amount', proposedValue: `₹${amount.toLocaleString('en-IN')}` },
            { field: 'Mode / Method', proposedValue: `${mode} (${method})` },
          ],
        },
      });
      return { status: 'PENDING_CONFIRMATION', operation: CONFIRMABLE_OPERATIONS.TX_CREATE, __pendingConfirmation: pending };
    },
  },
  {
    name: 'proposeDeleteTransaction',
    description: 'Prepare a confirmation preview to delete a Wallet transaction by transactionId.',
    requiredPermissions: ['wallet'],
    declaration: {
      name: 'proposeDeleteTransaction',
      description: 'Propose deleting a Wallet transaction by its exact transactionId.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          transactionId: { type: SchemaType.STRING },
        },
      },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, ['transactionId'], 'proposeDeleteTransaction');
      if (!cleanStr(args.transactionId)) throw createOpToolError(400, 'transactionId is required.', 'INVALID_TOOL_ARGS');
      return { transactionId: cleanStr(args.transactionId, 60) };
    },
    async execute({ transactionId }, actor) {
      const tx = await Transaction.findById(transactionId).lean();
      if (!tx) return { status: 'NOT_FOUND', message: 'Transaction not found.' };

      const pending = createPendingConfirmation({
        userId: actor.userId,
        operation: CONFIRMABLE_OPERATIONS.TX_DELETE,
        requiredPermissions: ['wallet'],
        targetId: String(tx._id),
        expectedUpdatedAt: tx.updatedAt ? new Date(tx.updatedAt).toISOString() : null,
        validatedPayload: { transactionId: String(tx._id) },
        preview: {
          operation: CONFIRMABLE_OPERATIONS.TX_DELETE,
          title: 'Confirm Delete Transaction',
          confirmLabel: 'Confirm Delete',
          warning: 'Deleting this transaction permanently removes it from the Wallet ledger.',
          changes: [
            { field: 'Name', currentValue: tx.name, proposedValue: 'DELETE' },
            { field: 'Amount', currentValue: `₹${toMoney(tx.amount).toLocaleString('en-IN')}`, proposedValue: 'DELETE' },
          ],
        },
      });
      return { status: 'PENDING_CONFIRMATION', operation: CONFIRMABLE_OPERATIONS.TX_DELETE, __pendingConfirmation: pending };
    },
  },

  // ======================== OTHER ADMIN MODULES (READ) ========================
  {
    name: 'getDelayWorkSummary',
    description: 'Read-only summary of delayed work entries.',
    requiredPermissions: ['dashboard', 'clients', 'todayWork'],
    declaration: {
      name: 'getDelayWorkSummary',
      description: 'Get recent delayed work items and counts.',
      parameters: { type: SchemaType.OBJECT, properties: {} },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, [], 'getDelayWorkSummary');
      return {};
    },
    async execute() {
      const items = await DelayWork.find({}).sort({ createdAt: -1 }).limit(15).lean();
      return {
        count: items.length,
        items: items.map((d) => ({
          id: String(d._id),
          clientName: d.clientName || d.title || 'Task',
          reason: cleanStr(d.reason || d.description || '', 120),
          status: d.status || 'Pending',
        })),
      };
    },
  },
  {
    name: 'getHrHearingsSummary',
    description: 'Read-only summary of HR hearings and disciplinary/review records.',
    requiredPermissions: ['hrHearings', 'staffDetail', 'dashboard'],
    declaration: {
      name: 'getHrHearingsSummary',
      description: 'Get recent HR hearings.',
      parameters: { type: SchemaType.OBJECT, properties: {} },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, [], 'getHrHearingsSummary');
      return {};
    },
    async execute() {
      const items = await HR_hearing.find({}).sort({ createdAt: -1 }).limit(15).lean();
      return {
        count: items.length,
        hearings: items.map((h) => ({
          id: String(h._id),
          employeeName: h.employeeName || h.name || 'Employee',
          status: h.status || 'Pending',
          date: h.date || h.createdAt,
        })),
      };
    },
  },
  {
    name: 'getTodayAssignedWorkSummary',
    description:
      "Read-only summary of today's assigned work across active staff (tasks assigned, completed count, and staff with pending work).",
    requiredPermissions: ['todayWork', 'staffDetail', 'dashboard'],
    declaration: {
      name: 'getTodayAssignedWorkSummary',
      description: "Get today's assigned work progress across staff.",
      parameters: { type: SchemaType.OBJECT, properties: {} },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, [], 'getTodayAssignedWorkSummary');
      return {};
    },
    async execute() {
      const todayKey = new Date().toISOString().slice(0, 10);
      const staffList = await Staff.find({ isRemoved: { $ne: true } })
        .select('name role department todayWork todayWorkDate')
        .lean();

      let totalTasks = 0;
      let completedTasks = 0;
      const pendingStaff = [];

      for (const s of staffList) {
        const tasks = Array.isArray(s.todayWork) ? s.todayWork : [];
        const isToday = !s.todayWorkDate || String(s.todayWorkDate).slice(0, 10) === todayKey;
        if (!isToday || tasks.length === 0) continue;

        totalTasks += tasks.length;
        const done = tasks.filter((t) => Boolean(t?.completed || t?.isCompleted || t?.status === 'Completed')).length;
        completedTasks += done;
        if (done < tasks.length) {
          pendingStaff.push({
            name: s.name,
            role: s.role || '',
            completed: done,
            total: tasks.length,
          });
        }
      }

      return {
        date: todayKey,
        totalStaff: staffList.length,
        totalTasks,
        completedTasks,
        pendingTasks: Math.max(0, totalTasks - completedTasks),
        pendingStaff: pendingStaff.slice(0, 12),
      };
    },
  },
  {
    name: 'getServiceCostsSummary',
    description:
      'Read-only summary of internal per-reel, per-post, and per-shoot rates plus estimated active client deliverables cost.',
    requiredPermissions: ['costs', 'clients', 'dashboard'],
    declaration: {
      name: 'getServiceCostsSummary',
      description: 'Get internal service costing rates (reel/post/shoot) and active client deliverables cost.',
      parameters: { type: SchemaType.OBJECT, properties: {} },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, [], 'getServiceCostsSummary');
      return {};
    },
    async execute() {
      const [setting, clients] = await Promise.all([
        GlobalSetting.findOne({ key: 'serviceCosts' }).lean(),
        Client.find({ isCompleted: { $ne: true } })
          .select('name reels posts shoots department')
          .lean(),
      ]);

      const rates = setting?.value || {};
      const perReelCost = Number(rates.perReelCost) >= 0 ? Number(rates.perReelCost) : 500;
      const perPostCost = Number(rates.perPostCost) >= 0 ? Number(rates.perPostCost) : 300;
      const perShootCost = Number(rates.perShootCost) >= 0 ? Number(rates.perShootCost) : 1500;

      let totalCost = 0;
      const breakdown = [];
      for (const c of clients) {
        const reels = Number(c.reels) || 0;
        const posts = Number(c.posts) || 0;
        const shoots = Number(c.shoots) || 0;
        if (reels === 0 && posts === 0 && shoots === 0) continue;
        const clientCost = reels * perReelCost + posts * perPostCost + shoots * perShootCost;
        totalCost += clientCost;
        breakdown.push({
          name: c.name,
          reels,
          posts,
          shoots,
          totalCost: toMoney(clientCost),
        });
      }

      return {
        rates: { perReelCost, perPostCost, perShootCost },
        activeClientsWithDeliverables: breakdown.length,
        estimatedTotalCost: toMoney(totalCost),
        topClients: breakdown.slice(0, 10),
      };
    },
  },
  {
    name: 'getMorningBriefing',
    description:
      "Read-only executive daily briefing combining active clients, pending payments, due/overdue company leads, today's assigned work progress, and salary lock status.",
    requiredPermissions: ['dashboard'],
    declaration: {
      name: 'getMorningBriefing',
      description: 'Get a complete daily business briefing for the admin.',
      parameters: { type: SchemaType.OBJECT, properties: {} },
    },
    validateArgs(raw) {
      const args = assertObj(raw);
      assertKeys(args, [], 'getMorningBriefing');
      return {};
    },
    async execute() {
      const now = new Date();
      const todayKey = now.toISOString().slice(0, 10);
      const endOfToday = new Date(`${todayKey}T23:59:59.999Z`);

      const [clients, dueLeads, staffList, salaryLockSetting] = await Promise.all([
        Client.find({ isCompleted: { $ne: true } }).select('name pendingAmount').lean(),
        CompanyLead.find({
          status: { $nin: ['Converted', 'Lost', 'Closed'] },
          followUpDate: { $lte: endOfToday },
        })
          .select('name status followUpDate')
          .limit(15)
          .lean(),
        Staff.find({ isRemoved: { $ne: true } }).select('name todayWork todayWorkDate').lean(),
        GlobalSetting.findOne({ key: 'isSalaryLocked' }).lean(),
      ]);

      let totalPendingPayments = 0;
      for (const c of clients) {
        totalPendingPayments += Number(c.pendingAmount) || 0;
      }

      let totalTasks = 0;
      let completedTasks = 0;
      for (const s of staffList) {
        const tasks = Array.isArray(s.todayWork) ? s.todayWork : [];
        const isToday = !s.todayWorkDate || String(s.todayWorkDate).slice(0, 10) === todayKey;
        if (!isToday || tasks.length === 0) continue;
        totalTasks += tasks.length;
        completedTasks += tasks.filter((t) =>
          Boolean(t?.completed || t?.isCompleted || t?.status === 'Completed')
        ).length;
      }

      return {
        date: todayKey,
        activeClients: clients.length,
        totalPendingPayments: toMoney(totalPendingPayments),
        dueOrOverdueLeadsCount: dueLeads.length,
        dueLeadsPreview: dueLeads.slice(0, 5).map((l) => ({
          name: l.name,
          status: l.status,
          followUpDate: l.followUpDate,
        })),
        todayWork: {
          totalTasks,
          completedTasks,
        },
        isSalaryLocked: Boolean(salaryLockSetting?.value),
      };
    },
  },
];

module.exports = {
  OPERATION_TOOL_DEFINITIONS,
  resolveExactStaff,
  resolveExactClient,
};
