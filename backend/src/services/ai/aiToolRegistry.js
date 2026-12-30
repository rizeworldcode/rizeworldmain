const { SchemaType } = require('@google/generative-ai');
const Client = require('../../models/Client');
const OldClient = require('../../models/OldClient');
const dashboardService = require('../dashboardService');
const revenueService = require('../revenueService');
const transactionService = require('../transactionService');
const clientAccountService = require('../clientAccountService');
const companyLeadService = require('../companyLeadService');
const {
  CONFIRMABLE_CRM_OPERATIONS,
  createPendingConfirmation,
} = require('./aiConfirmationService');
const { OPERATION_TOOL_DEFINITIONS } = require('./operations/operationTools');
const { toMoney, addMoney, clampNonNegative } = require('../../utils/money');

const MAX_TRANSACTION_ITEMS = 20;
const MAX_CLIENT_ITEMS = 20;
const MAX_PENDING_ITEMS = 25;
const MAX_DATE_RANGE_DAYS = 366;
const MAX_SEARCH_LENGTH = 60;

const VALID_PERIODS = ['day', 'week', 'month'];
const VALID_TX_TYPES = ['all', 'income', 'expense', 'client_payment', 'salary', 'other_expenses'];
const VALID_CLIENT_STATUSES = ['all', 'Pending', 'In Progress', 'Present', 'On Hold', 'Completed'];

function createToolError(statusCode, message, code = 'TOOL_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.publicMessage = message;
  err.code = code;
  return err;
}

function cleanShortText(val, maxLen = 80) {
  return String(val || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function assertPlainObject(args) {
  if (args === undefined || args === null) return {};
  if (typeof args !== 'object' || Array.isArray(args)) {
    throw createToolError(400, 'Tool arguments must be a JSON object.', 'INVALID_TOOL_ARGS');
  }
  return args;
}

function assertNoUnknownKeys(obj, allowedKeys, toolName) {
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.includes(key)) {
      throw createToolError(400, `Unexpected argument "${key}" for tool "${toolName}".`, 'INVALID_TOOL_ARGS');
    }
  }
}

function parseOptionalBoundedInt(val, defaultVal, minVal, maxVal, fieldName) {
  if (val === undefined || val === null || val === '') return defaultVal;
  const num = Number(val);
  if (!Number.isInteger(num) || num < minVal || num > maxVal) {
    throw createToolError(400, `"${fieldName}" must be an integer between ${minVal} and ${maxVal}.`, 'INVALID_TOOL_ARGS');
  }
  return num;
}

function parseOptionalIsoDate(val, fieldName) {
  if (val === undefined || val === null || val === '') return undefined;
  if (typeof val !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
    throw createToolError(400, `"${fieldName}" must follow YYYY-MM-DD format.`, 'INVALID_TOOL_ARGS');
  }
  const d = new Date(`${val.trim()}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) {
    throw createToolError(400, `"${fieldName}" is not a valid calendar date.`, 'INVALID_TOOL_ARGS');
  }
  return val.trim();
}

function validateDateRange(startDate, endDate) {
  if (startDate && endDate) {
    const startMs = new Date(`${startDate}T00:00:00.000Z`).getTime();
    const endMs = new Date(`${endDate}T00:00:00.000Z`).getTime();
    if (endMs < startMs) {
      throw createToolError(400, 'endDate cannot be earlier than startDate.', 'INVALID_TOOL_ARGS');
    }
    const diffDays = (endMs - startMs) / (1000 * 60 * 60 * 24);
    if (diffDays > MAX_DATE_RANGE_DAYS) {
      throw createToolError(400, `Date range cannot exceed ${MAX_DATE_RANGE_DAYS} days.`, 'INVALID_TOOL_ARGS');
    }
  }
}

function hasToolPermission(actor, requiredPermissions = []) {
  if (!actor || actor.role !== 'admin') return false;
  if (actor.adminRole === 'superadmin') return true;
  const perms = Array.isArray(actor.permissions) ? actor.permissions : [];
  if (perms.includes('all')) return true;
  return requiredPermissions.some((p) => perms.includes(p));
}

const TOOL_DEFINITIONS = [
  {
    name: 'getDashboardSummary',
    description: 'Read-only overview of high-level agency KPIs including total clients, active projects, total income, expenses, salary paid, net revenue, and today assigned work count.',
    requiredPermissions: ['dashboard'],
    declaration: {
      name: 'getDashboardSummary',
      description: 'Get high-level RizeWorld dashboard KPIs: client count, active projects, revenue, expenses, paid salary, and today assigned work ratio.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {},
      },
    },
    validateArgs(rawArgs) {
      const args = assertPlainObject(rawArgs);
      assertNoUnknownKeys(args, [], 'getDashboardSummary');
      return {};
    },
    async execute() {
      const stats = await dashboardService.getDashboardStatsData();
      return {
        totalClients: Number(stats.totalClients || 0),
        totalProjects: Number(stats.totalProjects || 0),
        totalIncome: toMoney(stats.totalClientRevenue || stats.totalReceived || 0),
        totalExpense: toMoney(stats.totalExpense || 0),
        totalPaidSalary: toMoney(stats.totalPaidSalary || 0),
        totalRevenue: toMoney(stats.totalRevenue || 0),
        todayAssignedWork: String(stats.todayAssignedWork || '0/0'),
      };
    },
  },
  {
    name: 'getRevenueSummary',
    description: 'Read-only overall financial totals (total income, salary expense, other expenses, total expenses, and net revenue) computed from the canonical ledger.',
    requiredPermissions: ['dashboard', 'wallet'],
    declaration: {
      name: 'getRevenueSummary',
      description: 'Get canonical all-time financial summary totals: totalIncome, totalPaidSalary, totalOtherExpenses, totalExpense, and net totalRevenue.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {},
      },
    },
    validateArgs(rawArgs) {
      const args = assertPlainObject(rawArgs);
      assertNoUnknownKeys(args, [], 'getRevenueSummary');
      return {};
    },
    async execute() {
      const totals = await revenueService.getCanonicalRevenueTotals();
      return {
        totalIncome: toMoney(totals.totalIncome),
        totalPaidSalary: toMoney(totals.totalPaidSalary),
        totalOtherExpenses: toMoney(totals.totalOtherExpenses),
        totalExpense: toMoney(totals.totalExpense),
        totalRevenue: toMoney(totals.totalRevenue),
      };
    },
  },
  {
    name: 'getRevenueByPeriod',
    description: 'Read-only revenue breakdown by time period bucket (last 7 days, last 4 weeks, or last 12 months).',
    requiredPermissions: ['dashboard', 'wallet'],
    declaration: {
      name: 'getRevenueByPeriod',
      description: 'Get income, expense, and net revenue broken down by day (7 days), week (4 weeks), or month (12 months).',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          period: {
            type: SchemaType.STRING,
            description: "Bucket size: 'day', 'week', or 'month'. Defaults to 'month'.",
            enum: VALID_PERIODS,
          },
        },
      },
    },
    validateArgs(rawArgs) {
      const args = assertPlainObject(rawArgs);
      assertNoUnknownKeys(args, ['period'], 'getRevenueByPeriod');
      const period = args.period === undefined ? 'month' : String(args.period).trim();
      if (!VALID_PERIODS.includes(period)) {
        throw createToolError(400, "period must be one of 'day', 'week', or 'month'.", 'INVALID_TOOL_ARGS');
      }
      return { period };
    },
    async execute({ period }) {
      const analytics = await revenueService.getCanonicalRevenueAnalytics(period);
      return {
        period: analytics.period,
        totalIncome: toMoney(analytics.totalIncome),
        totalExpense: toMoney(analytics.totalExpense),
        totalPaidSalary: toMoney(analytics.totalPaidSalary),
        totalOtherExpenses: toMoney(analytics.totalOtherExpenses),
        totalRevenue: toMoney(analytics.totalRevenue),
        buckets: (analytics.chartData || []).slice(-12).map((b) => ({
          label: cleanShortText(b.label, 40),
          income: toMoney(b.income),
          expense: toMoney(b.expense),
          revenue: toMoney(b.revenue),
        })),
      };
    },
  },
  {
    name: 'getTransactionSummary',
    description: 'Read-only summary and bounded recent entries from the unified Wallet ledger.',
    requiredPermissions: ['wallet'],
    declaration: {
      name: 'getTransactionSummary',
      description: 'Get summarized transaction totals and recent entries filtered optionally by type and YYYY-MM-DD date range.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          type: {
            type: SchemaType.STRING,
            description: "Filter type: 'all', 'income', 'expense', 'client_payment', 'salary', or 'other_expenses'.",
            enum: VALID_TX_TYPES,
          },
          startDate: {
            type: SchemaType.STRING,
            description: 'Optional inclusive start date in YYYY-MM-DD format.',
          },
          endDate: {
            type: SchemaType.STRING,
            description: 'Optional inclusive end date in YYYY-MM-DD format (max 366 days from startDate).',
          },
          limit: {
            type: SchemaType.INTEGER,
            description: `Maximum recent transactions to return (1 to ${MAX_TRANSACTION_ITEMS}, default 10).`,
          },
        },
      },
    },
    validateArgs(rawArgs) {
      const args = assertPlainObject(rawArgs);
      assertNoUnknownKeys(args, ['type', 'startDate', 'endDate', 'limit'], 'getTransactionSummary');
      const type = args.type === undefined ? 'all' : String(args.type).trim();
      if (!VALID_TX_TYPES.includes(type)) {
        throw createToolError(400, `type must be one of: ${VALID_TX_TYPES.join(', ')}.`, 'INVALID_TOOL_ARGS');
      }
      const startDate = parseOptionalIsoDate(args.startDate, 'startDate');
      const endDate = parseOptionalIsoDate(args.endDate, 'endDate');
      validateDateRange(startDate, endDate);
      const limit = parseOptionalBoundedInt(args.limit, 10, 1, MAX_TRANSACTION_ITEMS, 'limit');
      return { type, startDate, endDate, limit };
    },
    async execute({ type, startDate, endDate, limit }) {
      const entries = await transactionService.getAllTransactions({ type, startDate, endDate });
      const summary = revenueService.summarizeLedgerEntries(entries);
      return {
        matchedCount: entries.length,
        summary,
        recentTransactions: entries.slice(0, limit).map((t) => ({
          type: cleanShortText(t.type || t.source || 'transaction', 30),
          name: cleanShortText(t.name, 60),
          amount: toMoney(t.amount || 0),
          date: t.date ? new Date(t.date).toISOString().slice(0, 10) : '',
          mode: cleanShortText(t.mode, 20),
          description: cleanShortText(t.description, 100),
        })),
      };
    },
  },
  {
    name: 'getClientSummary',
    description: 'Read-only summary of client accounts, packages, billing totals, net paid amounts, and pending amounts without personal contact details.',
    requiredPermissions: ['clients'],
    declaration: {
      name: 'getClientSummary',
      description: 'Get summarized client counts, aggregate contract values, paid/pending totals, and a bounded list of client account summaries (optional status/name search).',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          status: {
            type: SchemaType.STRING,
            description: "Optional status filter: 'all', 'Pending', 'In Progress', 'Present', 'On Hold', or 'Completed'.",
            enum: VALID_CLIENT_STATUSES,
          },
          search: {
            type: SchemaType.STRING,
            description: 'Optional case-insensitive plain-text client name or package substring filter (max 60 chars).',
          },
          limit: {
            type: SchemaType.INTEGER,
            description: `Maximum client accounts to return (1 to ${MAX_CLIENT_ITEMS}, default 10).`,
          },
        },
      },
    },
    validateArgs(rawArgs) {
      const args = assertPlainObject(rawArgs);
      assertNoUnknownKeys(args, ['status', 'search', 'limit'], 'getClientSummary');
      const status = args.status === undefined ? 'all' : String(args.status).trim();
      if (!VALID_CLIENT_STATUSES.includes(status)) {
        throw createToolError(400, `status must be one of: ${VALID_CLIENT_STATUSES.join(', ')}.`, 'INVALID_TOOL_ARGS');
      }
      let search = '';
      if (args.search !== undefined && args.search !== null) {
        if (typeof args.search !== 'string') {
          throw createToolError(400, 'search must be a plain string.', 'INVALID_TOOL_ARGS');
        }
        search = args.search.trim();
        if (search.length > MAX_SEARCH_LENGTH) {
          throw createToolError(400, `search cannot exceed ${MAX_SEARCH_LENGTH} characters.`, 'INVALID_TOOL_ARGS');
        }
        if (/[$^{}[\]\\]/.test(search)) {
          throw createToolError(400, 'search contains disallowed operator characters.', 'INVALID_TOOL_ARGS');
        }
      }
      const limit = parseOptionalBoundedInt(args.limit, 10, 1, MAX_CLIENT_ITEMS, 'limit');
      return { status, search, limit };
    },
    async execute({ status, search, limit }) {
      const [clients, oldClients] = await Promise.all([
        Client.find().select('name package department status totalPrice paidAmount pendingAmount payments history createdAt').lean(),
        OldClient.find().select('name package department totalAmount totalPrice paidAmount pendingAmount payments history createdAt').lean(),
      ]);

      const combined = [
        ...(clients || []).map((c) => {
          const s = clientAccountService.calculateAccountSummary(c, { modelName: 'Client' });
          return {
            name: cleanShortText(c.name, 60),
            clientType: 'Active Client',
            status: cleanShortText(c.status || 'Present', 24),
            package: cleanShortText(c.package, 60),
            department: cleanShortText(c.department, 40),
            totalAmount: s.totalAmount,
            netPaid: s.netPaid,
            pendingAmount: s.pendingAmount,
            historyCyclesCount: Array.isArray(c.history) ? c.history.length : 0,
          };
        }),
        ...(oldClients || []).map((c) => {
          const s = clientAccountService.calculateAccountSummary(c, { modelName: 'OldClient' });
          return {
            name: cleanShortText(c.name, 60),
            clientType: 'Completed Client',
            status: 'Completed',
            package: cleanShortText(c.package || 'Old Client', 60),
            department: cleanShortText(c.department || 'Completed Project', 40),
            totalAmount: s.totalAmount,
            netPaid: s.netPaid,
            pendingAmount: s.pendingAmount,
            historyCyclesCount: Array.isArray(c.history) ? c.history.length : 0,
          };
        }),
      ];

      let filtered = combined;
      if (status !== 'all') {
        filtered = filtered.filter((c) => c.status === status);
      }
      if (search) {
        const q = search.toLowerCase();
        filtered = filtered.filter(
          (c) => c.name.toLowerCase().includes(q) || c.package.toLowerCase().includes(q)
        );
      }

      let aggregateTotal = 0;
      let aggregatePaid = 0;
      let aggregatePending = 0;
      for (const item of filtered) {
        aggregateTotal = addMoney(aggregateTotal, item.totalAmount);
        aggregatePaid = addMoney(aggregatePaid, item.netPaid);
        aggregatePending = addMoney(aggregatePending, item.pendingAmount);
      }

      return {
        matchedCount: filtered.length,
        aggregateTotalAmount: aggregateTotal,
        aggregateNetPaid: aggregatePaid,
        aggregatePendingAmount: aggregatePending,
        clients: filtered.slice(0, limit),
      };
    },
  },
  {
    name: 'getPendingPaymentsSummary',
    description: 'Read-only summary of pending client payment dues across active clients, old clients, and optionally archived history cycles.',
    requiredPermissions: ['clients', 'wallet'],
    declaration: {
      name: 'getPendingPaymentsSummary',
      description: 'Get total pending payment dues and top pending accounts sorted by highest pending amount.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          includePastCycles: {
            type: SchemaType.BOOLEAN,
            description: 'Whether to include unpaid balances on archived history cycles (default true).',
          },
          limit: {
            type: SchemaType.INTEGER,
            description: `Maximum pending payment entries to return (1 to ${MAX_PENDING_ITEMS}, default 15).`,
          },
        },
      },
    },
    validateArgs(rawArgs) {
      const args = assertPlainObject(rawArgs);
      assertNoUnknownKeys(args, ['includePastCycles', 'limit'], 'getPendingPaymentsSummary');
      let includePastCycles = true;
      if (args.includePastCycles !== undefined) {
        if (typeof args.includePastCycles !== 'boolean') {
          throw createToolError(400, 'includePastCycles must be a boolean.', 'INVALID_TOOL_ARGS');
        }
        includePastCycles = args.includePastCycles;
      }
      const limit = parseOptionalBoundedInt(args.limit, 15, 1, MAX_PENDING_ITEMS, 'limit');
      return { includePastCycles, limit };
    },
    async execute({ includePastCycles, limit }) {
      const [clients, oldClients] = await Promise.all([
        Client.find().select('name totalPrice paidAmount pendingAmount payments history').lean(),
        OldClient.find().select('name totalAmount totalPrice paidAmount pendingAmount payments history').lean(),
      ]);

      const pendingItems = [];
      let pendingCyclesCount = 0;

      const collectAccount = (doc, modelName, typeLabel) => {
        const s = clientAccountService.calculateAccountSummary(doc, { modelName });
        if (s.pendingAmount > 0) {
          pendingItems.push({
            name: cleanShortText(doc.name, 60),
            cycleType: typeLabel,
            totalAmount: s.totalAmount,
            paidAmount: s.netPaid,
            pendingAmount: s.pendingAmount,
          });
        }
        if (includePastCycles && Array.isArray(doc.history)) {
          for (const h of doc.history) {
            const hs = clientAccountService.calculateAccountSummary(h, { modelName: 'History' });
            if (hs.pendingAmount > 0) {
              pendingCyclesCount += 1;
              pendingItems.push({
                name: cleanShortText(`${doc.name || 'Client'} (Past Cycle)`, 75),
                cycleType: 'Past Cycle',
                totalAmount: hs.totalAmount,
                paidAmount: hs.netPaid,
                pendingAmount: hs.pendingAmount,
              });
            }
          }
        }
      };

      (clients || []).forEach((c) => collectAccount(c, 'Client', 'Active Client'));
      (oldClients || []).forEach((c) => collectAccount(c, 'OldClient', 'Completed Client'));

      pendingItems.sort((a, b) => b.pendingAmount - a.pendingAmount);

      let totalPendingAmount = 0;
      for (const item of pendingItems) {
        totalPendingAmount = addMoney(totalPendingAmount, item.pendingAmount);
      }

      return {
        totalPendingAmount: clampNonNegative(totalPendingAmount),
        pendingEntriesCount: pendingItems.length,
        pendingCyclesCount,
        items: pendingItems.slice(0, limit),
      };
    },
  },
  // ─── Controlled Company Leads CRM Tools (Read + Proposal-Only; Zero Direct Writes) ──
  {
    name: 'searchCompanyLeads',
    description: 'Search and filter existing Company Leads in CRM by name, company, phone, email, lead ID (unicId), status, or follow-up timing.',
    requiredPermissions: ['companyLeads'],
    declaration: {
      name: 'searchCompanyLeads',
      description: 'Search and read Company Leads (read-only) filtered optionally by query text, leadStatus, leadType, followUpFilter, or limit.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          query: {
            type: SchemaType.STRING,
            description: 'Optional plain-text search across name, companyName, phoneNumber, email, or unicId (max 60 chars).',
          },
          status: {
            type: SchemaType.STRING,
            description: "Optional leadStatus filter ('All', 'New Inquiry', 'Contacted', 'In Follow-up', 'Meeting Scheduled', 'Proposal Sent', 'Converted', 'Lost').",
          },
          leadType: {
            type: SchemaType.STRING,
            description: "Optional leadType filter ('All', 'Hot', 'Warm', 'Cold').",
          },
          followUpFilter: {
            type: SchemaType.STRING,
            description: "Optional follow-up filter: 'all', 'today', 'overdue', or 'upcoming'.",
            enum: ['all', 'today', 'overdue', 'upcoming'],
          },
          limit: {
            type: SchemaType.INTEGER,
            description: 'Maximum leads to return (1 to 15, default 10).',
          },
        },
      },
    },
    validateArgs(rawArgs) {
      const args = assertPlainObject(rawArgs);
      assertNoUnknownKeys(args, ['query', 'status', 'leadType', 'followUpFilter', 'limit'], 'searchCompanyLeads');
      let query = '';
      if (args.query !== undefined && args.query !== null) {
        if (typeof args.query !== 'string') {
          throw createToolError(400, 'query must be a string.', 'INVALID_TOOL_ARGS');
        }
        query = args.query.trim();
        if (query.length > MAX_SEARCH_LENGTH) {
          throw createToolError(400, `query cannot exceed ${MAX_SEARCH_LENGTH} characters.`, 'INVALID_TOOL_ARGS');
        }
      }
      const status = args.status ? String(args.status).trim() : 'All';
      if (status !== 'All' && !companyLeadService.LEAD_STATUSES.includes(status)) {
        throw createToolError(400, 'Invalid lead status filter.', 'INVALID_TOOL_ARGS');
      }
      const leadType = args.leadType ? String(args.leadType).trim() : 'All';
      if (leadType !== 'All' && !companyLeadService.LEAD_TYPES.includes(leadType)) {
        throw createToolError(400, 'Invalid leadType filter.', 'INVALID_TOOL_ARGS');
      }
      const followUpFilter = args.followUpFilter ? String(args.followUpFilter).trim() : 'all';
      if (!['all', 'today', 'overdue', 'upcoming'].includes(followUpFilter)) {
        throw createToolError(400, 'Invalid followUpFilter.', 'INVALID_TOOL_ARGS');
      }
      const limit = parseOptionalBoundedInt(args.limit, 10, 1, 15, 'limit');
      return { query, status, leadType, followUpFilter, limit };
    },
    async execute(args) {
      return companyLeadService.searchCompanyLeads(args);
    },
  },
  {
    name: 'getCompanyLeadDetails',
    description: 'Retrieve full details and recent history for a specific Company Lead by Mongo leadId or unique unicId (e.g. CL-1001).',
    requiredPermissions: ['companyLeads'],
    declaration: {
      name: 'getCompanyLeadDetails',
      description: 'Get details for one exact Company Lead by leadId or unicId (e.g. CL-1001).',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          leadId: { type: SchemaType.STRING, description: 'Mongo ObjectId of the lead.' },
          unicId: { type: SchemaType.STRING, description: 'Unique Lead ID such as CL-1001.' },
        },
      },
    },
    validateArgs(rawArgs) {
      const args = assertPlainObject(rawArgs);
      assertNoUnknownKeys(args, ['leadId', 'unicId'], 'getCompanyLeadDetails');
      const leadId = args.leadId ? String(args.leadId).trim() : undefined;
      const unicId = args.unicId ? String(args.unicId).trim() : undefined;
      if (!leadId && !unicId) {
        throw createToolError(400, 'Provide either leadId or unicId.', 'INVALID_TOOL_ARGS');
      }
      return { leadId, unicId };
    },
    async execute({ leadId, unicId }) {
      const resolved = await companyLeadService.resolveExactLead({ leadId, unicId });
      if (resolved.status !== 'EXACT') {
        throw createToolError(404, 'Company Lead not found.', 'LEAD_NOT_FOUND');
      }
      return companyLeadService.formatLeadSummary(resolved.lead, { includeDetails: true });
    },
  },
  {
    name: 'proposeCreateCompanyLead',
    description: 'Validate fields for a new Company Lead and prepare a confirmation preview. Does NOT save to database until the admin clicks Confirm.',
    requiredPermissions: ['companyLeads'],
    declaration: {
      name: 'proposeCreateCompanyLead',
      description: 'Validate and preview creation of a new Company Lead without saving. Asks for missing required fields (name, phoneNumber).',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          name: { type: SchemaType.STRING, description: 'Contact person name (required).' },
          phoneNumber: { type: SchemaType.STRING, description: 'Contact phone number (required).' },
          companyName: { type: SchemaType.STRING, description: 'Company or business name.' },
          email: { type: SchemaType.STRING, description: 'Optional email address.' },
          whatsappNumber: { type: SchemaType.STRING, description: 'Optional WhatsApp number.' },
          state: { type: SchemaType.STRING, description: 'Optional state/location.' },
          purpose: { type: SchemaType.STRING, description: 'Service or inquiry purpose.' },
          leadType: { type: SchemaType.STRING, description: "Optional 'Hot', 'Warm', or 'Cold'." },
          leadSource: { type: SchemaType.STRING, description: 'Optional lead source.' },
          leadStatus: { type: SchemaType.STRING, description: 'Optional initial status.' },
          nextAction: { type: SchemaType.STRING, description: 'Optional next follow-up action.' },
          nextFollowUpDate: { type: SchemaType.STRING, description: 'Optional follow-up date (YYYY-MM-DD).' },
          notes: { type: SchemaType.STRING, description: 'Optional notes.' },
        },
      },
    },
    validateArgs(rawArgs) {
      const args = assertPlainObject(rawArgs);
      assertNoUnknownKeys(
        args,
        [
          'name',
          'phoneNumber',
          'companyName',
          'email',
          'whatsappNumber',
          'state',
          'purpose',
          'leadType',
          'leadSource',
          'leadStatus',
          'nextAction',
          'nextFollowUpDate',
          'notes',
        ],
        'proposeCreateCompanyLead'
      );
      return args;
    },
    async execute(args, actor) {
      const validation = await companyLeadService.validateAiLeadCreateInput(args);
      if (!validation.valid) {
        return {
          status: 'MISSING_FIELDS',
          missingFields: validation.missingFields,
          message: `Cannot preview lead creation yet. Missing required fields: ${validation.missingFields.join(', ')}. Ask the user for these details.`,
        };
      }

      const nextUnicId = await companyLeadService.generateNextLeadId();
      const previewFields = [
        { field: 'Lead ID (Auto)', proposedValue: nextUnicId },
        { field: 'Name', proposedValue: validation.payload.name },
        { field: 'Phone Number', proposedValue: validation.payload.phoneNumber },
        ...(validation.payload.companyName ? [{ field: 'Company', proposedValue: validation.payload.companyName }] : []),
        ...(validation.payload.email ? [{ field: 'Email', proposedValue: validation.payload.email }] : []),
        ...(validation.payload.purpose ? [{ field: 'Purpose', proposedValue: validation.payload.purpose }] : []),
        { field: 'Status', proposedValue: validation.payload.leadStatus },
        { field: 'Lead Type', proposedValue: validation.payload.leadType },
        { field: 'Source', proposedValue: validation.payload.leadSource },
      ];

      const pending = createPendingConfirmation({
        userId: actor.userId,
        operation: CONFIRMABLE_CRM_OPERATIONS.CREATE,
        unicId: nextUnicId,
        validatedPayload: validation.payload,
        preview: {
          operation: CONFIRMABLE_CRM_OPERATIONS.CREATE,
          title: 'Create New Company Lead',
          confirmLabel: 'Confirm Create',
          leadSummary: {
            unicId: nextUnicId,
            name: validation.payload.name,
            companyName: validation.payload.companyName,
            phoneNumber: validation.payload.phoneNumber,
            leadStatus: validation.payload.leadStatus,
          },
          changes: previewFields,
        },
      });

      return {
        status: 'PENDING_CONFIRMATION',
        operation: CONFIRMABLE_CRM_OPERATIONS.CREATE,
        leadPreview: pending.preview.leadSummary,
        __pendingConfirmation: pending,
      };
    },
  },
  {
    name: 'proposeUpdateCompanyLead',
    description: 'Locate one exact existing Company Lead and prepare a confirmation preview of proposed changes without modifying unspecified fields or saving.',
    requiredPermissions: ['companyLeads'],
    declaration: {
      name: 'proposeUpdateCompanyLead',
      description: 'Preview an edit to one exact existing Company Lead. Returns AMBIGUOUS if multiple leads match so the user can clarify.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          leadId: { type: SchemaType.STRING, description: 'Exact Mongo leadId if known.' },
          unicId: { type: SchemaType.STRING, description: 'Exact Lead ID (e.g. CL-1001) if known.' },
          search: { type: SchemaType.STRING, description: 'Name, company, or phone to find the exact lead when ID is unknown.' },
          updates: {
            type: SchemaType.OBJECT,
            description: 'Only the fields to change (e.g. leadStatus, leadType, nextAction, nextFollowUpDate, notes, purpose, companyName, lastConversation).',
            properties: {
              name: { type: SchemaType.STRING },
              companyName: { type: SchemaType.STRING },
              phoneNumber: { type: SchemaType.STRING },
              email: { type: SchemaType.STRING },
              purpose: { type: SchemaType.STRING },
              leadType: { type: SchemaType.STRING },
              leadSource: { type: SchemaType.STRING },
              leadStatus: { type: SchemaType.STRING },
              nextAction: { type: SchemaType.STRING },
              nextFollowUpDate: { type: SchemaType.STRING },
              lastConversation: { type: SchemaType.STRING },
              lostReason: { type: SchemaType.STRING },
              notes: { type: SchemaType.STRING },
            },
          },
        },
        required: ['updates'],
      },
    },
    validateArgs(rawArgs) {
      const args = assertPlainObject(rawArgs);
      assertNoUnknownKeys(args, ['leadId', 'unicId', 'search', 'updates'], 'proposeUpdateCompanyLead');
      if (!args.leadId && !args.unicId && !args.search) {
        throw createToolError(400, 'Provide leadId, unicId, or search to identify the lead.', 'INVALID_TOOL_ARGS');
      }
      if (!args.updates || typeof args.updates !== 'object' || Array.isArray(args.updates)) {
        throw createToolError(400, 'updates object is required.', 'INVALID_TOOL_ARGS');
      }
      const updateKeys = Object.keys(args.updates);
      if (updateKeys.length === 0) {
        throw createToolError(400, 'Provide at least one field in updates.', 'INVALID_TOOL_ARGS');
      }
      assertNoUnknownKeys(
        args.updates,
        [
          'name',
          'companyName',
          'phoneNumber',
          'whatsappNumber',
          'email',
          'address',
          'state',
          'purpose',
          'leadType',
          'leadSource',
          'leadStatus',
          'leadPersonName',
          'assignedStaffId',
          'lastConversation',
          'nextFollowUpDate',
          'nextAction',
          'lostReason',
          'notes',
        ],
        'proposeUpdateCompanyLead.updates'
      );
      return args;
    },
    async execute({ leadId, unicId, search, updates }, actor) {
      const resolved = await companyLeadService.resolveExactLead({ leadId, unicId, search });
      if (resolved.status === 'NOT_FOUND') {
        return { status: 'NOT_FOUND', message: 'No matching Company Lead was found.' };
      }
      if (resolved.status === 'AMBIGUOUS') {
        return {
          status: 'AMBIGUOUS',
          matches: resolved.matches,
          message: 'Multiple leads matched. Ask the user to choose the exact lead by Lead ID (unicId) or phone number.',
        };
      }

      const existing = resolved.lead;
      const cleanedUpdates = await companyLeadService.validateAiLeadUpdateInput(updates);

      const changes = Object.entries(cleanedUpdates).map(([field, proposedValue]) => ({
        field,
        currentValue:
          existing[field] instanceof Date
            ? existing[field].toISOString().slice(0, 10)
            : String(existing[field] ?? ''),
        proposedValue: String(proposedValue ?? ''),
      }));

      const pending = createPendingConfirmation({
        userId: actor.userId,
        operation: CONFIRMABLE_CRM_OPERATIONS.UPDATE,
        leadId: String(existing._id),
        unicId: existing.unicId,
        validatedPayload: { updates: cleanedUpdates },
        preview: {
          operation: CONFIRMABLE_CRM_OPERATIONS.UPDATE,
          title: 'Confirm Lead Update',
          confirmLabel: 'Confirm Update',
          leadSummary: companyLeadService.formatLeadSummary(existing),
          changes,
        },
      });

      return {
        status: 'PENDING_CONFIRMATION',
        operation: CONFIRMABLE_CRM_OPERATIONS.UPDATE,
        unicId: existing.unicId,
        name: existing.name,
        changes,
        __pendingConfirmation: pending,
      };
    },
  },
  {
    name: 'proposeDeleteCompanyLead',
    description: 'Locate one exact existing Company Lead and prepare a deletion confirmation preview. Never deletes automatically or on ambiguous matches.',
    requiredPermissions: ['companyLeads'],
    declaration: {
      name: 'proposeDeleteCompanyLead',
      description: 'Preview permanent deletion of one exact Company Lead. Refuses ambiguous matches.',
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          leadId: { type: SchemaType.STRING, description: 'Exact Mongo leadId if known.' },
          unicId: { type: SchemaType.STRING, description: 'Exact Lead ID (e.g. CL-1001) if known.' },
          search: { type: SchemaType.STRING, description: 'Exact name, phone, or email to locate the lead if ID is unknown.' },
        },
      },
    },
    validateArgs(rawArgs) {
      const args = assertPlainObject(rawArgs);
      assertNoUnknownKeys(args, ['leadId', 'unicId', 'search'], 'proposeDeleteCompanyLead');
      if (!args.leadId && !args.unicId && !args.search) {
        throw createToolError(400, 'Provide leadId, unicId, or search to identify the lead.', 'INVALID_TOOL_ARGS');
      }
      return args;
    },
    async execute({ leadId, unicId, search }, actor) {
      const resolved = await companyLeadService.resolveExactLead({ leadId, unicId, search });
      if (resolved.status === 'NOT_FOUND') {
        return { status: 'NOT_FOUND', message: 'No matching Company Lead was found.' };
      }
      if (resolved.status === 'AMBIGUOUS') {
        return {
          status: 'AMBIGUOUS',
          matches: resolved.matches,
          message: 'Multiple leads matched. Ask the user to specify the exact Lead ID (unicId) before requesting deletion.',
        };
      }

      const existing = resolved.lead;
      const summary = companyLeadService.formatLeadSummary(existing);
      const warning =
        'Deleting this Company Lead permanently removes the lead record and its follow-up notifications.';

      const pending = createPendingConfirmation({
        userId: actor.userId,
        operation: CONFIRMABLE_CRM_OPERATIONS.DELETE,
        leadId: String(existing._id),
        unicId: existing.unicId,
        validatedPayload: { leadId: String(existing._id) },
        preview: {
          operation: CONFIRMABLE_CRM_OPERATIONS.DELETE,
          title: 'Confirm Lead Deletion',
          confirmLabel: 'Confirm Delete',
          leadSummary: summary,
          warning,
          changes: [
            { field: 'Lead ID', currentValue: summary.unicId, proposedValue: 'PERMANENT DELETE' },
            { field: 'Name', currentValue: summary.name, proposedValue: 'PERMANENT DELETE' },
          ],
        },
      });

      return {
        status: 'PENDING_CONFIRMATION',
        operation: CONFIRMABLE_CRM_OPERATIONS.DELETE,
        unicId: existing.unicId,
        name: existing.name,
        warning,
        __pendingConfirmation: pending,
      };
    },
  },
];

const ALL_TOOL_DEFINITIONS = [...TOOL_DEFINITIONS, ...OPERATION_TOOL_DEFINITIONS];
const TOOL_MAP = new Map(ALL_TOOL_DEFINITIONS.map((t) => [t.name, t]));

/**
 * Return only Gemini function declarations that the authenticated actor actually has permission to invoke.
 */
function getAllowedFunctionDeclarations(actor, { includeOperations = false } = {}) {
  const source = includeOperations ? ALL_TOOL_DEFINITIONS : TOOL_DEFINITIONS;
  return source.filter((tool) => hasToolPermission(actor, tool.requiredPermissions)).map(
    (tool) => tool.declaration
  );
}

/**
 * Server-side strictly allowlisted, permission-checked, argument-validated tool executor.
 * Never allows dynamic models, raw queries, writes, or unapproved tools.
 */
async function executeAllowlistedTool(toolName, rawArgs, actor) {
  const cleanName = String(toolName || '').trim();
  const tool = TOOL_MAP.get(cleanName);

  if (!tool) {
    throw createToolError(400, `Tool "${cleanName}" is not in the approved read-only registry.`, 'UNKNOWN_TOOL');
  }

  if (!hasToolPermission(actor, tool.requiredPermissions)) {
    throw createToolError(
      403,
      `Access denied: You do not have permission for "${cleanName}".`,
      'TOOL_FORBIDDEN'
    );
  }

  const validatedArgs = tool.validateArgs(rawArgs);
  return tool.execute(validatedArgs, actor);
}

module.exports = {
  TOOL_DEFINITIONS,
  ALL_TOOL_DEFINITIONS,
  MAX_TRANSACTION_ITEMS,
  MAX_CLIENT_ITEMS,
  MAX_PENDING_ITEMS,
  MAX_DATE_RANGE_DAYS,
  hasToolPermission,
  getAllowedFunctionDeclarations,
  executeAllowlistedTool,
  createToolError,
};
