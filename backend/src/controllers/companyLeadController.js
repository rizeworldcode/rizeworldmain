const CompanyLead = require('../models/CompanyLead');
const cache = require('../utils/cache');
const companyLeadService = require('../services/companyLeadService');

const generateNextLeadId = companyLeadService.generateNextLeadId;

// GET /api/company-leads/next-id
exports.getNextUnicId = async (req, res) => {
  try {
    const nextUnicId = await generateNextLeadId();
    return res.status(200).json({
      success: true,
      nextUnicId
    });
  } catch (error) {
    console.error('Error getting next lead ID:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to generate next unique ID',
      error: error.message
    });
  }
};

// GET /api/company-leads/reminders (Optimized Single-Query with In-Memory Categorization & Caching)
exports.getLeadReminders = async (req, res) => {
  try {
    const { assignedStaffId, leadPersonName, targetDate } = req.query;

    const baseDate = targetDate ? new Date(targetDate) : new Date();
    const startOfDay = new Date(baseDate);
    startOfDay.setHours(0, 0, 0, 0);

    const endOfDay = new Date(baseDate);
    endOfDay.setHours(23, 59, 59, 999);

    const next48Hours = new Date(endOfDay.getTime() + 48 * 60 * 60 * 1000);

    const cacheKey = `lead-reminders:${assignedStaffId || 'all'}:${leadPersonName || 'all'}:${startOfDay.toISOString().slice(0, 10)}`;

    const responsePayload = await cache.fetchOrCompute(cacheKey, async () => {
      const baseQuery = {
        leadStatus: { $nin: ['Converted', 'Lost'] },
        nextFollowUpDate: { $exists: true, $ne: null, $lte: next48Hours }
      };

      if (assignedStaffId) {
        baseQuery.assignedStaffId = assignedStaffId;
      } else if (leadPersonName && leadPersonName !== 'All') {
        baseQuery.leadPersonName = new RegExp(leadPersonName.trim(), 'i');
      }

      // Single fast query for all overdue, today, and upcoming leads within 48h
      const allRelevantLeads = await CompanyLead.find(baseQuery)
        .populate('assignedStaffId', 'name employeeId department')
        .sort({ nextFollowUpDate: 1 })
        .lean();

      const todayLeads = [];
      const overdueLeads = [];
      const upcomingLeads = [];
      const startMs = startOfDay.getTime();
      const endMs = endOfDay.getTime();

      for (const lead of allRelevantLeads) {
        const followUpMs = new Date(lead.nextFollowUpDate).getTime();
        if (followUpMs < startMs) {
          overdueLeads.push(lead);
        } else if (followUpMs <= endMs) {
          todayLeads.push(lead);
        } else {
          upcomingLeads.push(lead);
        }
      }

      const urgentCount = todayLeads.length + overdueLeads.length;
      const totalCount = urgentCount + upcomingLeads.length;

      return {
        success: true,
        totalCount,
        urgentCount,
        todayCount: todayLeads.length,
        overdueCount: overdueLeads.length,
        upcomingCount: upcomingLeads.length,
        data: {
          today: todayLeads,
          overdue: overdueLeads,
          upcoming: upcomingLeads,
          all: [...overdueLeads, ...todayLeads, ...upcomingLeads]
        }
      };
    }, 45); // 45s TTL cache coalesces repeated tab requests

    return res.status(200).json(responsePayload);
  } catch (error) {
    console.error('Error fetching lead reminders:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch lead reminders',
      error: error.message
    });
  }
};

// POST /api/company-leads
exports.createLead = async (req, res) => {
  try {
    const newLead = await companyLeadService.createLeadRecord(req.body, {
      name: (req.user && req.user.name) || 'Admin',
    });

    return res.status(201).json({
      success: true,
      message: 'Lead created successfully',
      data: newLead
    });
  } catch (error) {
    console.error('Error creating company lead:', error);
    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        message: 'A lead with this Unique ID or information already exists.'
      });
    }
    return res.status(error?.statusCode || 500).json({
      success: false,
      message: error.message || 'Failed to create lead',
      error: error.message
    });
  }
};

// GET /api/company-leads
exports.getAllLeads = async (req, res) => {
  try {
    const {
      search,
      status,
      leadType,
      leadSource,
      assignedStaffId,
      leadPersonName,
      startDate,
      endDate
    } = req.query;

    const query = {};

    if (search && search.trim()) {
      const regex = new RegExp(search.trim(), 'i');
      query.$or = [
        { name: regex },
        { companyName: regex },
        { phoneNumber: regex },
        { whatsappNumber: regex },
        { email: regex },
        { unicId: regex },
        { purpose: regex },
        { address: regex }
      ];
    }

    if (status && status !== 'All') {
      query.leadStatus = status;
    }

    if (leadType && leadType !== 'All') {
      query.leadType = leadType;
    }

    if (leadSource && leadSource !== 'All') {
      query.leadSource = leadSource;
    }

    if (assignedStaffId) {
      query.assignedStaffId = assignedStaffId;
    }

    if (leadPersonName && leadPersonName !== 'All') {
      query.leadPersonName = new RegExp(leadPersonName.trim(), 'i');
    }

    if (startDate || endDate) {
      query.enquiryDate = {};
      if (startDate) query.enquiryDate.$gte = new Date(startDate);
      if (endDate) {
        const eDate = new Date(endDate);
        eDate.setHours(23, 59, 59, 999);
        query.enquiryDate.$lte = eDate;
      }
    }

    const leads = await CompanyLead.find(query)
      .populate('assignedStaffId', 'name employeeId department')
      .sort({ createdAt: -1 })
      .lean();

    // Summary stats
    const total = leads.length;
    const newInquiries = leads.filter(l => l.leadStatus === 'New Inquiry').length;
    const inFollowUp = leads.filter(l => l.leadStatus === 'In Follow-up' || l.leadStatus === 'Contacted').length;
    const converted = leads.filter(l => l.leadStatus === 'Converted').length;
    const lost = leads.filter(l => l.leadStatus === 'Lost').length;

    return res.status(200).json({
      success: true,
      count: total,
      stats: {
        total,
        newInquiries,
        inFollowUp,
        converted,
        lost
      },
      data: leads
    });
  } catch (error) {
    console.error('Error fetching leads:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch company leads',
      error: error.message
    });
  }
};

// GET /api/company-leads/:id
exports.getLeadById = async (req, res) => {
  try {
    const { id } = req.params;
    const lead = await CompanyLead.findById(id).populate('assignedStaffId', 'name employeeId department');
    if (!lead) {
      return res.status(404).json({ success: false, message: 'Lead not found' });
    }
    return res.status(200).json({ success: true, data: lead });
  } catch (error) {
    console.error('Error fetching lead by id:', error);
    return res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

// PUT /api/company-leads/:id
exports.updateLead = async (req, res) => {
  try {
    const existingLead = await companyLeadService.updateLeadRecord(req.params.id, req.body, {
      name: (req.user && req.user.name) || 'Admin',
    });

    return res.status(200).json({
      success: true,
      message: 'Lead updated successfully',
      data: existingLead
    });
  } catch (error) {
    console.error('Error updating lead:', error);
    return res.status(error?.statusCode || 500).json({
      success: false,
      message: error.message || 'Failed to update lead',
      error: error.message
    });
  }
};

// DELETE /api/company-leads/:id
exports.deleteLead = async (req, res) => {
  try {
    await companyLeadService.deleteLeadRecord(req.params.id);

    return res.status(200).json({
      success: true,
      message: 'Lead deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting lead:', error);
    return res.status(error?.statusCode || 500).json({
      success: false,
      message: error.message || 'Failed to delete lead',
      error: error.message
    });
  }
};
