const mongoose = require('mongoose');
const CompanyLead = require('../models/CompanyLead');
const Staff = require('../models/Staff');
const cache = require('../utils/cache');

const LEAD_STATUSES = [
  'New Inquiry',
  'Contacted',
  'In Follow-up',
  'Meeting Scheduled',
  'Proposal Sent',
  'Converted',
  'Lost',
];

const LEAD_SOURCES = [
  'Website',
  'Referral',
  'Social Media',
  'Google Ads',
  'Cold Call',
  'Exhibition',
  'WhatsApp',
  'Direct Walk-in',
  'Other',
];

const NEXT_ACTIONS = ['Call', 'Meeting', 'WhatsApp', 'Email', 'Visit', 'Demo', 'Other'];
const LEAD_TYPES = ['Hot', 'Warm', 'Cold'];

function createServiceError(statusCode, message, code = 'CRM_SERVICE_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.publicMessage = message;
  err.code = code;
  return err;
}

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizePhoneDigits(phone) {
  return String(phone || '').replace(/\D/g, '');
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

function formatLeadSummary(lead, { includeDetails = false } = {}) {
  if (!lead) return null;
  const assignedObj =
    lead.assignedStaffId && typeof lead.assignedStaffId === 'object'
      ? lead.assignedStaffId
      : null;

  const base = {
    id: String(lead._id),
    unicId: lead.unicId || '',
    name: lead.name || '',
    companyName: lead.companyName || '',
    phoneNumber: lead.phoneNumber || '',
    email: lead.email || '',
    state: lead.state || '',
    purpose: lead.purpose || '',
    leadType: lead.leadType || 'Warm',
    leadSource: lead.leadSource || 'Website',
    leadStatus: lead.leadStatus || 'New Inquiry',
    leadPersonName: lead.leadPersonName || '',
    assignedStaffName: assignedObj?.name || '',
    nextAction: lead.nextAction || 'Call',
    nextFollowUpDate: lead.nextFollowUpDate ? new Date(lead.nextFollowUpDate).toISOString().slice(0, 10) : '',
    lastConversation: lead.lastConversation || '',
  };

  if (includeDetails) {
    base.whatsappNumber = lead.whatsappNumber || '';
    base.address = lead.address || '';
    base.notes = lead.notes || '';
    base.lostReason = lead.lostReason || '';
    base.enquiryDate = lead.enquiryDate ? new Date(lead.enquiryDate).toISOString().slice(0, 10) : '';
    base.recentHistory = Array.isArray(lead.history)
      ? lead.history.slice(0, 5).map((h) => ({
          message: String(h.message || '').slice(0, 160),
          action: h.action || '',
          updatedBy: h.updatedBy || '',
          date: h.date ? new Date(h.date).toISOString().slice(0, 10) : '',
        }))
      : [];
  }

  return base;
}

async function generateNextLeadId() {
  try {
    const lastLead = await CompanyLead.findOne({ unicId: /^CL-\d+$/i }).sort({ createdAt: -1 });
    if (lastLead && lastLead.unicId) {
      const match = lastLead.unicId.match(/\d+/);
      if (match) {
        const nextNum = parseInt(match[0], 10) + 1;
        return `CL-${nextNum}`;
      }
    }
    const count = await CompanyLead.countDocuments();
    return `CL-${1001 + count}`;
  } catch {
    return `CL-${Date.now().toString().slice(-4)}`;
  }
}

/**
 * Validate and normalize payload for AI-triggered lead creation.
 * Identifies missing required fields (`name`, `phoneNumber`) so the assistant can ask cleanly.
 */
async function validateAiLeadCreateInput(raw = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw createServiceError(400, 'Lead data must be an object.', 'INVALID_LEAD_INPUT');
  }

  const missingFields = [];
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const phoneNumber = typeof raw.phoneNumber === 'string' ? raw.phoneNumber.trim() : '';

  if (!name) missingFields.push('name');
  if (!phoneNumber) missingFields.push('phoneNumber');

  if (missingFields.length > 0) {
    return { valid: false, missingFields };
  }

  if (name.length < 2 || name.length > 100) {
    throw createServiceError(400, 'Lead name must be between 2 and 100 characters.', 'INVALID_LEAD_INPUT');
  }

  const digits = normalizePhoneDigits(phoneNumber);
  if (digits.length < 7 || digits.length > 15) {
    throw createServiceError(400, 'Please provide a valid phone number (7 to 15 digits).', 'INVALID_LEAD_INPUT');
  }

  const email = raw.email ? String(raw.email).trim().toLowerCase() : '';
  if (email && !isValidEmail(email)) {
    throw createServiceError(400, 'Please provide a valid email address.', 'INVALID_LEAD_INPUT');
  }

  const leadStatus = raw.leadStatus ? String(raw.leadStatus).trim() : 'New Inquiry';
  if (!LEAD_STATUSES.includes(leadStatus)) {
    throw createServiceError(400, `leadStatus must be one of: ${LEAD_STATUSES.join(', ')}.`, 'INVALID_LEAD_INPUT');
  }

  const leadType = raw.leadType ? String(raw.leadType).trim() : 'Warm';
  if (!LEAD_TYPES.includes(leadType)) {
    throw createServiceError(400, `leadType must be one of: ${LEAD_TYPES.join(', ')}.`, 'INVALID_LEAD_INPUT');
  }

  const leadSource = raw.leadSource ? String(raw.leadSource).trim() : 'Website';
  if (!LEAD_SOURCES.includes(leadSource)) {
    throw createServiceError(400, `leadSource must be one of: ${LEAD_SOURCES.join(', ')}.`, 'INVALID_LEAD_INPUT');
  }

  const nextAction = raw.nextAction ? String(raw.nextAction).trim() : 'Call';
  if (!NEXT_ACTIONS.includes(nextAction)) {
    throw createServiceError(400, `nextAction must be one of: ${NEXT_ACTIONS.join(', ')}.`, 'INVALID_LEAD_INPUT');
  }

  let nextFollowUpDate = null;
  if (raw.nextFollowUpDate) {
    const parsedDate = new Date(raw.nextFollowUpDate);
    if (Number.isNaN(parsedDate.getTime())) {
      throw createServiceError(400, 'nextFollowUpDate must be a valid date.', 'INVALID_LEAD_INPUT');
    }
    nextFollowUpDate = parsedDate.toISOString();
  }

  let assignedStaffId = null;
  if (raw.assignedStaffId) {
    if (!mongoose.Types.ObjectId.isValid(String(raw.assignedStaffId))) {
      throw createServiceError(400, 'assignedStaffId is invalid.', 'INVALID_LEAD_INPUT');
    }
    const staffExists = await Staff.findById(raw.assignedStaffId).select('_id').lean();
    if (!staffExists) {
      throw createServiceError(400, 'Assigned staff member was not found.', 'INVALID_LEAD_INPUT');
    }
    assignedStaffId = String(raw.assignedStaffId);
  }

  // Prevent duplicate leads by matching existing phone number tail or exact phoneNumber
  const tailDigits = digits.slice(-10);
  const existingByPhone = await CompanyLead.findOne({
    phoneNumber: { $regex: `${escapeRegex(tailDigits)}$` },
  })
    .select('_id unicId name phoneNumber companyName')
    .lean();

  if (existingByPhone) {
    throw createServiceError(
      409,
      `A lead with a matching phone number already exists (${existingByPhone.unicId}: ${existingByPhone.name}).`,
      'DUPLICATE_LEAD'
    );
  }

  return {
    valid: true,
    missingFields: [],
    payload: {
      name,
      companyName: raw.companyName ? String(raw.companyName).trim().slice(0, 120) : '',
      phoneNumber,
      whatsappNumber: raw.whatsappNumber ? String(raw.whatsappNumber).trim() : phoneNumber,
      email,
      address: raw.address ? String(raw.address).trim().slice(0, 200) : '',
      state: raw.state ? String(raw.state).trim().slice(0, 60) : '',
      purpose: raw.purpose ? String(raw.purpose).trim().slice(0, 200) : '',
      leadType,
      leadSource,
      leadStatus,
      leadPersonName: raw.leadPersonName ? String(raw.leadPersonName).trim().slice(0, 80) : '',
      assignedStaffId,
      lastConversation: raw.lastConversation ? String(raw.lastConversation).trim().slice(0, 500) : '',
      nextFollowUpDate,
      nextAction,
      notes: raw.notes ? String(raw.notes).trim().slice(0, 500) : '',
    },
  };
}

/**
 * Validate partial updates for AI-triggered lead edit without touching unspecified fields.
 */
async function validateAiLeadUpdateInput(rawUpdates = {}) {
  if (!rawUpdates || typeof rawUpdates !== 'object' || Array.isArray(rawUpdates)) {
    throw createServiceError(400, 'Update payload must be an object.', 'INVALID_LEAD_INPUT');
  }

  const ALLOWED_UPDATE_KEYS = new Set([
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
  ]);

  const cleaned = {};
  for (const [key, val] of Object.entries(rawUpdates)) {
    if (!ALLOWED_UPDATE_KEYS.has(key)) {
      throw createServiceError(400, `Field "${key}" cannot be modified via AI.`, 'INVALID_LEAD_INPUT');
    }
    if (val === undefined) continue;

    if (key === 'name') {
      const str = String(val || '').trim();
      if (str.length < 2 || str.length > 100) {
        throw createServiceError(400, 'Lead name must be between 2 and 100 characters.', 'INVALID_LEAD_INPUT');
      }
      cleaned.name = str;
    } else if (key === 'phoneNumber' || key === 'whatsappNumber') {
      const str = String(val || '').trim();
      const digits = normalizePhoneDigits(str);
      if (digits.length < 7 || digits.length > 15) {
        throw createServiceError(400, `${key} must contain 7 to 15 digits.`, 'INVALID_LEAD_INPUT');
      }
      cleaned[key] = str;
    } else if (key === 'email') {
      const str = String(val || '').trim().toLowerCase();
      if (str && !isValidEmail(str)) {
        throw createServiceError(400, 'Please provide a valid email address.', 'INVALID_LEAD_INPUT');
      }
      cleaned.email = str;
    } else if (key === 'leadStatus') {
      const str = String(val || '').trim();
      if (!LEAD_STATUSES.includes(str)) {
        throw createServiceError(400, `leadStatus must be one of: ${LEAD_STATUSES.join(', ')}.`, 'INVALID_LEAD_INPUT');
      }
      cleaned.leadStatus = str;
    } else if (key === 'leadType') {
      const str = String(val || '').trim();
      if (!LEAD_TYPES.includes(str)) {
        throw createServiceError(400, `leadType must be one of: ${LEAD_TYPES.join(', ')}.`, 'INVALID_LEAD_INPUT');
      }
      cleaned.leadType = str;
    } else if (key === 'leadSource') {
      const str = String(val || '').trim();
      if (!LEAD_SOURCES.includes(str)) {
        throw createServiceError(400, `leadSource must be one of: ${LEAD_SOURCES.join(', ')}.`, 'INVALID_LEAD_INPUT');
      }
      cleaned.leadSource = str;
    } else if (key === 'nextAction') {
      const str = String(val || '').trim();
      if (!NEXT_ACTIONS.includes(str)) {
        throw createServiceError(400, `nextAction must be one of: ${NEXT_ACTIONS.join(', ')}.`, 'INVALID_LEAD_INPUT');
      }
      cleaned.nextAction = str;
    } else if (key === 'nextFollowUpDate') {
      if (val === null || val === '') {
        cleaned.nextFollowUpDate = null;
      } else {
        const d = new Date(val);
        if (Number.isNaN(d.getTime())) {
          throw createServiceError(400, 'nextFollowUpDate must be a valid date.', 'INVALID_LEAD_INPUT');
        }
        cleaned.nextFollowUpDate = d.toISOString();
      }
    } else if (key === 'assignedStaffId') {
      if (val === null || val === '') {
        cleaned.assignedStaffId = null;
      } else {
        if (!mongoose.Types.ObjectId.isValid(String(val))) {
          throw createServiceError(400, 'assignedStaffId is invalid.', 'INVALID_LEAD_INPUT');
        }
        const staffExists = await Staff.findById(val).select('_id').lean();
        if (!staffExists) {
          throw createServiceError(400, 'Assigned staff member was not found.', 'INVALID_LEAD_INPUT');
        }
        cleaned.assignedStaffId = String(val);
      }
    } else {
      cleaned[key] = String(val || '').trim().slice(0, 500);
    }
  }

  if (Object.keys(cleaned).length === 0) {
    throw createServiceError(400, 'At least one valid field update is required.', 'INVALID_LEAD_INPUT');
  }

  return cleaned;
}

/**
 * Read-only CRM search preserving filter semantics while escaping regex inputs and capping results.
 */
async function searchCompanyLeads(filters = {}) {
  const {
    query: searchText,
    status,
    leadType,
    leadSource,
    assignedStaffId,
    leadPersonName,
    followUpFilter,
    limit = 10,
  } = filters;

  const mongoQuery = {};

  if (searchText && String(searchText).trim()) {
    const escaped = escapeRegex(String(searchText).trim());
    const regex = new RegExp(escaped, 'i');
    mongoQuery.$or = [
      { name: regex },
      { companyName: regex },
      { phoneNumber: regex },
      { whatsappNumber: regex },
      { email: regex },
      { unicId: regex },
      { purpose: regex },
    ];
  }

  if (status && status !== 'All') {
    mongoQuery.leadStatus = status;
  }
  if (leadType && leadType !== 'All') {
    mongoQuery.leadType = leadType;
  }
  if (leadSource && leadSource !== 'All') {
    mongoQuery.leadSource = leadSource;
  }
  if (assignedStaffId && mongoose.Types.ObjectId.isValid(String(assignedStaffId))) {
    mongoQuery.assignedStaffId = assignedStaffId;
  }
  if (leadPersonName && leadPersonName !== 'All') {
    mongoQuery.leadPersonName = new RegExp(escapeRegex(String(leadPersonName).trim()), 'i');
  }

  const leads = await CompanyLead.find(mongoQuery)
    .populate('assignedStaffId', 'name employeeId department')
    .sort({ createdAt: -1 })
    .lean();

  let filtered = Array.isArray(leads) ? leads : [];

  if (followUpFilter && followUpFilter !== 'all') {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 59, 999);
    const next48Hours = new Date(endOfDay.getTime() + 48 * 60 * 60 * 1000);

    filtered = filtered.filter((l) => {
      if (!l.nextFollowUpDate || l.leadStatus === 'Converted' || l.leadStatus === 'Lost') return false;
      const ms = new Date(l.nextFollowUpDate).getTime();
      if (followUpFilter === 'overdue') return ms < startOfDay.getTime();
      if (followUpFilter === 'today') return ms >= startOfDay.getTime() && ms <= endOfDay.getTime();
      if (followUpFilter === 'upcoming') return ms > endOfDay.getTime() && ms <= next48Hours.getTime();
      return true;
    });
  }

  const boundedLimit = Math.min(20, Math.max(1, Number(limit) || 10));
  return {
    totalMatched: filtered.length,
    leads: filtered.slice(0, boundedLimit).map((l) => formatLeadSummary(l)),
  };
}

/**
 * Unambiguously resolve a single lead by ObjectId, unicId, or search text.
 * Refuses to pick arbitrarily when multiple leads match.
 */
async function resolveExactLead({ leadId, unicId, search }) {
  if (leadId) {
    if (!mongoose.Types.ObjectId.isValid(String(leadId))) {
      throw createServiceError(400, 'Invalid leadId format.', 'INVALID_LEAD_INPUT');
    }
    const lead = await CompanyLead.findById(leadId).populate('assignedStaffId', 'name employeeId department').lean();
    if (!lead) return { status: 'NOT_FOUND', matches: [] };
    return { status: 'EXACT', lead };
  }

  if (unicId && String(unicId).trim()) {
    const cleanUnic = String(unicId).trim().toUpperCase();
    const lead = await CompanyLead.findOne({ unicId: cleanUnic })
      .populate('assignedStaffId', 'name employeeId department')
      .lean();
    if (!lead) return { status: 'NOT_FOUND', matches: [] };
    return { status: 'EXACT', lead };
  }

  const cleanSearch = String(search || '').trim();
  if (!cleanSearch) {
    throw createServiceError(400, 'Provide leadId, unicId, or a search query to identify the lead.', 'INVALID_LEAD_INPUT');
  }

  const escaped = escapeRegex(cleanSearch);
  const regex = new RegExp(escaped, 'i');
  const matches = await CompanyLead.find({
    $or: [
      { unicId: regex },
      { name: regex },
      { companyName: regex },
      { phoneNumber: regex },
      { email: regex },
    ],
  })
    .populate('assignedStaffId', 'name employeeId department')
    .sort({ createdAt: -1 })
    .limit(6)
    .lean();

  if (!matches || matches.length === 0) {
    return { status: 'NOT_FOUND', matches: [] };
  }
  if (matches.length > 1) {
    return {
      status: 'AMBIGUOUS',
      matches: matches.slice(0, 5).map((m) => formatLeadSummary(m)),
    };
  }
  return { status: 'EXACT', lead: matches[0] };
}

/**
 * Canonical create Lead persistence (shared by manual controller & confirmed AI workflow).
 */
async function createLeadRecord(rawPayload, actor = {}) {
  let {
    unicId,
    name,
    companyName,
    phoneNumber,
    whatsappNumber,
    email,
    address,
    state,
    purpose,
    leadType,
    leadSource,
    enquiryDate,
    leadStatus,
    leadPersonName,
    assignedStaffId,
    lastConversation,
    nextFollowUpDate,
    nextAction,
    lostReason,
    notes,
  } = rawPayload || {};

  if (!name || !String(name).trim()) {
    throw createServiceError(400, 'Lead or contact name is required');
  }
  if (!phoneNumber || !String(phoneNumber).trim()) {
    throw createServiceError(400, 'Phone number is required');
  }

  if (!unicId || !String(unicId).trim()) {
    unicId = await generateNextLeadId();
  } else {
    unicId = String(unicId).trim().toUpperCase();
    const existing = await CompanyLead.findOne({ unicId });
    if (existing) {
      throw createServiceError(
        400,
        `Lead ID "${unicId}" already exists. Please choose a different unique ID or leave empty to auto-generate.`
      );
    }
  }

  const history = [];
  if (lastConversation || notes) {
    history.push({
      message: lastConversation || notes,
      action: nextAction || 'Call',
      nextFollowUpDate: nextFollowUpDate ? new Date(nextFollowUpDate) : null,
      updatedBy: leadPersonName || actor.name || 'Admin',
      date: new Date(),
    });
  }

  const newLead = new CompanyLead({
    unicId,
    name: String(name).trim(),
    companyName: companyName ? String(companyName).trim() : '',
    phoneNumber: String(phoneNumber).trim(),
    whatsappNumber: whatsappNumber ? String(whatsappNumber).trim() : String(phoneNumber).trim(),
    email: email ? String(email).trim().toLowerCase() : '',
    address: address ? String(address).trim() : '',
    state: state ? String(state).trim() : '',
    purpose: purpose ? String(purpose).trim() : '',
    leadType: leadType || 'Warm',
    leadSource: leadSource || 'Website',
    enquiryDate: enquiryDate ? new Date(enquiryDate) : new Date(),
    leadStatus: leadStatus || 'New Inquiry',
    leadPersonName: leadPersonName ? String(leadPersonName).trim() : '',
    assignedStaffId: assignedStaffId || null,
    lastConversation: lastConversation ? String(lastConversation).trim() : '',
    nextFollowUpDate: nextFollowUpDate ? new Date(nextFollowUpDate) : null,
    nextAction: nextAction || 'Call',
    lostReason: lostReason ? String(lostReason).trim() : '',
    notes: notes ? String(notes).trim() : '',
    history,
  });

  await newLead.save();
  cache.flushByPrefix('lead-reminders:');

  if (newLead.assignedStaffId && newLead.nextFollowUpDate) {
    try {
      const { notifyLeadAssignedStaff } = require('../utils/notificationService');
      await notifyLeadAssignedStaff(newLead);
    } catch (notifErr) {
      console.error('Error notifying assigned staff for lead creation:', notifErr);
    }
  }

  return newLead;
}

/**
 * Canonical update Lead persistence (shared by manual controller & confirmed AI workflow).
 */
async function updateLeadRecord(id, rawUpdates = {}, actor = {}) {
  const existingLead = await CompanyLead.findById(id);
  if (!existingLead) {
    throw createServiceError(404, 'Lead not found');
  }

  const updates = { ...rawUpdates };

  if (
    updates.newConversationMessage ||
    (updates.lastConversation && updates.lastConversation !== existingLead.lastConversation)
  ) {
    const msg = updates.newConversationMessage || updates.lastConversation;
    if (!Array.isArray(existingLead.history)) existingLead.history = [];
    existingLead.history.unshift({
      message: msg,
      action: updates.nextAction || existingLead.nextAction,
      nextFollowUpDate: updates.nextFollowUpDate
        ? new Date(updates.nextFollowUpDate)
        : existingLead.nextFollowUpDate,
      updatedBy: updates.leadPersonName || actor.name || 'Admin',
      date: new Date(),
    });
  }

  Object.assign(existingLead, updates);
  await existingLead.save();
  cache.flushByPrefix('lead-reminders:');

  if (
    existingLead.assignedStaffId &&
    existingLead.nextFollowUpDate &&
    existingLead.leadStatus !== 'Converted' &&
    existingLead.leadStatus !== 'Lost'
  ) {
    try {
      const { notifyLeadAssignedStaff } = require('../utils/notificationService');
      await notifyLeadAssignedStaff(existingLead);
    } catch (notifErr) {
      console.error('Error notifying assigned staff for lead update:', notifErr);
    }
  } else if (existingLead.leadStatus === 'Converted' || existingLead.leadStatus === 'Lost') {
    try {
      const Notification = require('../models/Notification');
      await Notification.deleteMany({ leadId: existingLead._id });
      cache.flushByPrefix('notifications:');
    } catch (notifErr) {
      console.error('Error removing notifications for converted/lost lead:', notifErr);
    }
  }

  return existingLead;
}

/**
 * Canonical delete Lead persistence (preserves existing hard-delete behavior + notification cleanup).
 */
async function deleteLeadRecord(id) {
  const deleted = await CompanyLead.findByIdAndDelete(id);
  if (!deleted) {
    throw createServiceError(404, 'Lead not found');
  }

  cache.flushByPrefix('lead-reminders:');

  try {
    const Notification = require('../models/Notification');
    await Notification.deleteMany({ leadId: id });
    cache.flushByPrefix('notifications:');
  } catch (notifErr) {
    console.error('Error removing notifications for deleted lead:', notifErr);
  }

  return deleted;
}

module.exports = {
  LEAD_STATUSES,
  LEAD_SOURCES,
  NEXT_ACTIONS,
  LEAD_TYPES,
  escapeRegex,
  formatLeadSummary,
  generateNextLeadId,
  validateAiLeadCreateInput,
  validateAiLeadUpdateInput,
  searchCompanyLeads,
  resolveExactLead,
  createLeadRecord,
  updateLeadRecord,
  deleteLeadRecord,
};
