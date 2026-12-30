const Staff = require('../../../models/Staff');
const Client = require('../../../models/Client');
const Transaction = require('../../../models/Transaction');
const cache = require('../../../utils/cache');
const salaryService = require('../../salaryService');
const clientAccountService = require('../../clientAccountService');
const paymentService = require('../../paymentService');
const transactionService = require('../../transactionService');
const companyLeadService = require('../../companyLeadService');
const {
  CONFIRMABLE_OPERATIONS,
  createConfirmationError,
  auditCrmAction,
} = require('../aiConfirmationService');
const { toMoney } = require('../../../utils/money');

function assertOptimisticTimestamp(record, doc) {
  if (!record.expectedUpdatedAt || !doc?.updatedAt) return;
  const expectedIso = new Date(record.expectedUpdatedAt).toISOString();
  const actualIso = new Date(doc.updatedAt).toISOString();
  if (expectedIso !== actualIso) {
    throw createConfirmationError(
      409,
      'This record was modified by another administrator after the preview was generated. Please request the operation again.',
      'CONCURRENT_MODIFICATION'
    );
  }
}

function parseWorkDetail(workDetail) {
  if (!workDetail || typeof workDetail !== 'string') return [];
  try {
    const { parseWorkDetailToTasks } = require('../../../controllers/clientController');
    return typeof parseWorkDetailToTasks === 'function' ? parseWorkDetailToTasks(workDetail) : [];
  } catch {
    return [];
  }
}

/**
 * Execute an already-claimed, permission-verified, owner-bound confirmed operation.
 */
async function executeConfirmedOperation(record, actor) {
  const op = record.operation;
  const payload = record.validatedPayload || {};

  // ======================== CRM OPERATIONS ========================
  if (op === CONFIRMABLE_OPERATIONS.CREATE) {
    const revalidated = await companyLeadService.validateAiLeadCreateInput(payload);
    if (!revalidated.valid) {
      throw createConfirmationError(400, 'Stored lead creation data is incomplete.', 'INVALID_PAYLOAD');
    }
    const createdLead = await companyLeadService.createLeadRecord(revalidated.payload, actor);
    auditCrmAction({
      actorId: actor.userId,
      role: actor.adminRole || actor.role,
      operation: op,
      leadId: createdLead._id,
      unicId: createdLead.unicId,
      confirmationId: record.confirmationId,
      result: 'SUCCESS',
    });
    return {
      statusCode: 201,
      data: {
        operation: op,
        message: `Lead created successfully (${createdLead.unicId}).`,
        lead: companyLeadService.formatLeadSummary(createdLead),
      },
    };
  }

  if (op === CONFIRMABLE_OPERATIONS.UPDATE) {
    const cleanedUpdates = await companyLeadService.validateAiLeadUpdateInput(payload.updates);
    const updatedLead = await companyLeadService.updateLeadRecord(record.leadId, cleanedUpdates, actor);
    auditCrmAction({
      actorId: actor.userId,
      role: actor.adminRole || actor.role,
      operation: op,
      leadId: updatedLead._id,
      unicId: updatedLead.unicId,
      confirmationId: record.confirmationId,
      result: 'SUCCESS',
    });
    return {
      statusCode: 200,
      data: {
        operation: op,
        message: `Lead updated successfully (${updatedLead.unicId}).`,
        lead: companyLeadService.formatLeadSummary(updatedLead),
      },
    };
  }

  if (op === CONFIRMABLE_OPERATIONS.DELETE) {
    const deleted = await companyLeadService.deleteLeadRecord(record.leadId);
    auditCrmAction({
      actorId: actor.userId,
      role: actor.adminRole || actor.role,
      operation: op,
      leadId: deleted._id,
      unicId: deleted.unicId,
      confirmationId: record.confirmationId,
      result: 'SUCCESS',
    });
    return {
      statusCode: 200,
      data: {
        operation: op,
        message: `Lead deleted successfully (${deleted.unicId}).`,
        lead: { id: String(deleted._id), unicId: deleted.unicId, name: deleted.name },
      },
    };
  }

  // ======================== EMPLOYEE & PAYROLL OPERATIONS ========================
  if (op === CONFIRMABLE_OPERATIONS.EMP_CREATE) {
    const dup = await Staff.findOne({ email: payload.email }).select('_id').lean();
    if (dup) {
      throw createConfirmationError(409, `An employee with email "${payload.email}" already exists.`, 'DUPLICATE_EMPLOYEE');
    }
    const count = await Staff.countDocuments();
    const employeeId = `RW-${1000 + count + 1}`;
    const staff = new Staff({
      ...payload,
      employeeId,
      salaryRevisions: [
        {
          effectiveDate: new Date(),
          monthlySalary: payload.monthlySalary,
          jobType: payload.jobType,
        },
      ],
    });
    await staff.save();
    cache.del('staff:all');
    auditCrmAction({
      actorId: actor.userId,
      role: actor.adminRole || actor.role,
      operation: op,
      targetId: staff._id,
      unicId: staff.employeeId,
      confirmationId: record.confirmationId,
      result: 'SUCCESS',
    });
    return {
      statusCode: 201,
      data: {
        operation: op,
        message: `Employee ${staff.name} (${staff.employeeId}) created successfully.`,
        record: {
          staffId: String(staff._id),
          employeeId: staff.employeeId,
          name: staff.name,
          department: staff.department,
          monthlySalary: toMoney(staff.monthlySalary),
        },
      },
    };
  }

  if (op === CONFIRMABLE_OPERATIONS.EMP_UPDATE_SALARY) {
    const staff = await Staff.findOne({ _id: payload.staffId, isRemoved: { $ne: true } });
    if (!staff) {
      throw createConfirmationError(404, 'Employee not found or already removed.', 'NOT_FOUND');
    }
    assertOptimisticTimestamp(record, staff);
    if (payload.expectedSalary !== undefined && toMoney(staff.monthlySalary) !== toMoney(payload.expectedSalary)) {
      throw createConfirmationError(
        409,
        'Employee salary changed concurrently before confirmation. Please request the salary update again.',
        'CONCURRENT_MODIFICATION'
      );
    }

    const newSalary = toMoney(payload.newSalary);
    const effectiveDate = new Date(payload.effectiveDate || new Date().toISOString().split('T')[0]);

    if (!Array.isArray(staff.salaryRevisions)) staff.salaryRevisions = [];
    if (staff.salaryRevisions.length === 0) {
      staff.salaryRevisions.push({
        effectiveDate: staff.joiningDate || staff.createdAt || new Date(2026, 0, 1),
        monthlySalary: staff.monthlySalary,
        jobType: staff.jobType,
      });
    }

    const targetKey = effectiveDate.toISOString().split('T')[0];
    const idx = staff.salaryRevisions.findIndex(
      (r) => new Date(r.effectiveDate).toISOString().split('T')[0] === targetKey
    );
    if (idx !== -1) {
      staff.salaryRevisions[idx].monthlySalary = newSalary;
      staff.salaryRevisions[idx].jobType = staff.jobType;
    } else {
      staff.salaryRevisions.push({ effectiveDate, monthlySalary: newSalary, jobType: staff.jobType });
    }
    staff.salaryRevisions.sort((a, b) => new Date(a.effectiveDate) - new Date(b.effectiveDate));
    staff.monthlySalary = newSalary;

    await staff.save();
    cache.del('staff:all');
    auditCrmAction({
      actorId: actor.userId,
      role: actor.adminRole || actor.role,
      operation: op,
      targetId: staff._id,
      unicId: staff.employeeId,
      confirmationId: record.confirmationId,
      result: 'SUCCESS',
    });
    return {
      statusCode: 200,
      data: {
        operation: op,
        message: `${staff.name}'s monthly salary updated to ₹${newSalary.toLocaleString('en-IN')}.`,
        record: {
          staffId: String(staff._id),
          employeeId: staff.employeeId,
          name: staff.name,
          monthlySalary: newSalary,
        },
      },
    };
  }

  if (op === CONFIRMABLE_OPERATIONS.EMP_UPDATE) {
    const staff = await Staff.findOne({ _id: payload.staffId, isRemoved: { $ne: true } });
    if (!staff) throw createConfirmationError(404, 'Employee not found.', 'NOT_FOUND');
    assertOptimisticTimestamp(record, staff);
    Object.assign(staff, payload.updates || {});
    await staff.save();
    cache.del('staff:all');
    auditCrmAction({
      actorId: actor.userId,
      role: actor.adminRole || actor.role,
      operation: op,
      targetId: staff._id,
      unicId: staff.employeeId,
      confirmationId: record.confirmationId,
      result: 'SUCCESS',
    });
    return {
      statusCode: 200,
      data: {
        operation: op,
        message: `Employee ${staff.name} updated successfully.`,
        record: { staffId: String(staff._id), name: staff.name, department: staff.department, role: staff.role },
      },
    };
  }

  if (op === CONFIRMABLE_OPERATIONS.EMP_ADD_ADVANCE) {
    const updated = await salaryService.addAdvance(payload.staffId, {
      amount: payload.amount,
      reason: payload.reason,
      mode: payload.mode,
      method: payload.method,
    });
    auditCrmAction({
      actorId: actor.userId,
      role: actor.adminRole || actor.role,
      operation: op,
      targetId: payload.staffId,
      confirmationId: record.confirmationId,
      result: 'SUCCESS',
    });
    return {
      statusCode: 200,
      data: {
        operation: op,
        message: `Advance of ₹${toMoney(payload.amount).toLocaleString('en-IN')} recorded for ${updated?.name || 'employee'}.`,
      },
    };
  }

  if (op === CONFIRMABLE_OPERATIONS.EMP_MARK_ATTENDANCE) {
    const staff = await Staff.findOne({ _id: payload.staffId, isRemoved: { $ne: true } });
    if (!staff) throw createConfirmationError(404, 'Employee not found.', 'NOT_FOUND');
    assertOptimisticTimestamp(record, staff);

    const recordDate = payload.date ? new Date(`${payload.date}T12:00:00.000Z`) : new Date();
    const startOfDay = new Date(recordDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(recordDate);
    endOfDay.setHours(23, 59, 59, 999);

    if (!Array.isArray(staff.attendance)) staff.attendance = [];
    staff.attendance = staff.attendance.filter((a) => {
      const d = new Date(a.date);
      return d < startOfDay || d > endOfDay;
    });
    staff.attendance.push({ date: recordDate, status: payload.status });

    const today = new Date();
    if (recordDate.toDateString() === today.toDateString()) {
      staff.status = payload.status;
    }

    await staff.save();
    cache.del('staff:all');
    auditCrmAction({
      actorId: actor.userId,
      role: actor.adminRole || actor.role,
      operation: op,
      targetId: staff._id,
      unicId: staff.employeeId,
      confirmationId: record.confirmationId,
      result: 'SUCCESS',
    });
    return {
      statusCode: 200,
      data: {
        operation: op,
        message: `Attendance marked as ${payload.status} for ${staff.name} on ${payload.date}.`,
        record: {
          staffId: String(staff._id),
          employeeId: staff.employeeId,
          name: staff.name,
          status: payload.status,
          date: payload.date,
        },
      },
    };
  }

  if (op === CONFIRMABLE_OPERATIONS.EMP_CLOCK_IN || op === CONFIRMABLE_OPERATIONS.EMP_CLOCK_OUT) {
    const staffController = require('../../../controllers/staffController');
    const isClockIn = op === CONFIRMABLE_OPERATIONS.EMP_CLOCK_IN;
    const handler = isClockIn ? staffController.clockInStaff : staffController.clockOutStaff;

    const mockReq = {
      params: { id: payload.staffId },
      body: isClockIn
        ? (payload.clockInTime ? { clockInTime: payload.clockInTime } : {})
        : (payload.clockOutTime ? { clockOutTime: payload.clockOutTime } : {}),
    };

    let capturedStatus = 200;
    let capturedBody = null;
    const mockRes = {
      status(code) {
        capturedStatus = code;
        return this;
      },
      json(body) {
        capturedBody = body;
        return this;
      },
    };

    await handler(mockReq, mockRes);

    if (capturedStatus >= 400 || !capturedBody?.success) {
      throw createConfirmationError(
        capturedStatus >= 400 ? capturedStatus : 400,
        capturedBody?.message || `Unable to ${isClockIn ? 'clock in' : 'clock out'} employee.`,
        'CLOCK_ACTION_FAILED'
      );
    }

    auditCrmAction({
      actorId: actor.userId,
      role: actor.adminRole || actor.role,
      operation: op,
      targetId: payload.staffId,
      confirmationId: record.confirmationId,
      result: 'SUCCESS',
    });
    return {
      statusCode: capturedStatus,
      data: {
        operation: op,
        message: capturedBody?.message || `Employee ${isClockIn ? 'clocked in' : 'clocked out'} successfully.`,
      },
    };
  }

  if (op === CONFIRMABLE_OPERATIONS.EMP_DELETE) {
    const staff = await Staff.findOne({ _id: payload.staffId, isRemoved: { $ne: true } });
    if (!staff) throw createConfirmationError(404, 'Employee not found or already removed.', 'NOT_FOUND');
    assertOptimisticTimestamp(record, staff);
    staff.isRemoved = true;
    staff.removedAt = new Date();
    await staff.save();
    cache.del('staff:all');
    auditCrmAction({
      actorId: actor.userId,
      role: actor.adminRole || actor.role,
      operation: op,
      targetId: staff._id,
      unicId: staff.employeeId,
      confirmationId: record.confirmationId,
      result: 'SUCCESS',
    });
    return {
      statusCode: 200,
      data: {
        operation: op,
        message: `Employee ${staff.name} moved to Removed Employees.`,
      },
    };
  }

  // ======================== CLIENT, PROJECT & PAYMENT OPERATIONS ========================
  if (op === CONFIRMABLE_OPERATIONS.CLIENT_CREATE) {
    const dup = await Client.findOne({ email: payload.email }).select('_id').lean();
    if (dup) throw createConfirmationError(409, `A client with email "${payload.email}" already exists.`, 'DUPLICATE_CLIENT');
    const balances = clientAccountService.computeInitialBalances(payload.totalAmount, 0);
    const client = new Client({
      name: payload.name,
      email: payload.email,
      phone: payload.phone,
      department: payload.department,
      package: payload.package || '',
      workDetail: payload.workDetail || '',
      totalPrice: balances.totalAmount,
      pendingAmount: balances.pendingAmount,
      startDate: new Date(),
      deadline: payload.deadline ? new Date(payload.deadline) : null,
      status: 'Present',
      tasks: parseWorkDetail(payload.workDetail),
    });
    await client.save();
    cache.flushByPrefix('clients:');
    cache.flushByPrefix('dashboard:');
    auditCrmAction({
      actorId: actor.userId,
      role: actor.adminRole || actor.role,
      operation: op,
      targetId: client._id,
      confirmationId: record.confirmationId,
      result: 'SUCCESS',
    });
    return {
      statusCode: 201,
      data: {
        operation: op,
        message: `Client ${client.name} created successfully in Clients module.`,
        record: {
          clientId: String(client._id),
          name: client.name,
          department: client.department,
          totalPrice: toMoney(client.totalPrice),
          pendingAmount: toMoney(client.pendingAmount),
        },
      },
    };
  }

  if (op === CONFIRMABLE_OPERATIONS.CLIENT_UPDATE) {
    const client = await Client.findById(payload.clientId);
    if (!client) throw createConfirmationError(404, 'Client not found.', 'NOT_FOUND');
    assertOptimisticTimestamp(record, client);

    const updates = payload.updates || {};
    if (updates.status !== undefined) client.status = updates.status;
    if (updates.department !== undefined) client.department = updates.department;
    if (updates.package !== undefined) client.package = updates.package;
    if (updates.phone !== undefined) client.phone = updates.phone;
    if (updates.workDetail !== undefined) {
      client.workDetail = updates.workDetail;
      const regenerated = parseWorkDetail(updates.workDetail);
      if (regenerated.length > 0) client.tasks = regenerated;
    }
    if (updates.totalAmount !== undefined) {
      const balances = clientAccountService.computeInitialBalances(updates.totalAmount, client.paidAmount || 0);
      client.totalPrice = balances.totalAmount;
      client.pendingAmount = balances.pendingAmount;
    }

    await client.save();
    cache.flushByPrefix('clients:');
    cache.flushByPrefix('dashboard:');
    auditCrmAction({
      actorId: actor.userId,
      role: actor.adminRole || actor.role,
      operation: op,
      targetId: client._id,
      confirmationId: record.confirmationId,
      result: 'SUCCESS',
    });
    return {
      statusCode: 200,
      data: {
        operation: op,
        message: `Client ${client.name} updated successfully.`,
        record: {
          clientId: String(client._id),
          name: client.name,
          status: client.status,
          totalPrice: toMoney(client.totalPrice),
          pendingAmount: toMoney(client.pendingAmount),
        },
      },
    };
  }

  if (op === CONFIRMABLE_OPERATIONS.CLIENT_RECORD_PAYMENT) {
    const client = await Client.findById(payload.clientId).select('updatedAt pendingAmount').lean();
    if (!client) throw createConfirmationError(404, 'Client not found.', 'NOT_FOUND');
    assertOptimisticTimestamp(record, client);
    if (payload.expectedPendingAmount !== undefined && toMoney(client.pendingAmount) !== toMoney(payload.expectedPendingAmount)) {
      throw createConfirmationError(409, 'Client pending balance changed concurrently. Please preview again.', 'CONCURRENT_MODIFICATION');
    }

    const res = await paymentService.recordClientPayment({
      clientId: payload.clientId,
      amount: payload.amount,
      mode: payload.mode,
      utr: payload.utr,
    });
    auditCrmAction({
      actorId: actor.userId,
      role: actor.adminRole || actor.role,
      operation: op,
      targetId: payload.clientId,
      confirmationId: record.confirmationId,
      result: 'SUCCESS',
    });
    return {
      statusCode: 200,
      data: {
        operation: op,
        message: `Payment of ₹${toMoney(payload.amount).toLocaleString('en-IN')} recorded successfully.`,
        record: {
          clientId: String(payload.clientId),
          paidAmount: toMoney(res?.client?.paidAmount ?? 0),
          pendingAmount: toMoney(res?.client?.pendingAmount ?? 0),
        },
      },
    };
  }

  if (op === CONFIRMABLE_OPERATIONS.CLIENT_UPDATE_TASK) {
    const client = await Client.findById(payload.clientId);
    if (!client) throw createConfirmationError(404, 'Client not found.', 'NOT_FOUND');
    assertOptimisticTimestamp(record, client);
    const task = (client.tasks || []).id(payload.taskId);
    if (!task) throw createConfirmationError(404, 'Task not found on client.', 'NOT_FOUND');
    if (payload.status) task.status = payload.status;
    if (payload.completed !== undefined) task.completed = payload.completed;
    await client.save();
    cache.flushByPrefix('clients:');
    auditCrmAction({
      actorId: actor.userId,
      role: actor.adminRole || actor.role,
      operation: op,
      targetId: client._id,
      confirmationId: record.confirmationId,
      result: 'SUCCESS',
    });
    return {
      statusCode: 200,
      data: {
        operation: op,
        message: `Task "${task.name}" updated to ${task.status} (${task.completed}/${task.total}).`,
      },
    };
  }

  // ======================== WALLET / TRANSACTION OPERATIONS ========================
  if (op === CONFIRMABLE_OPERATIONS.TX_CREATE) {
    const tx = await transactionService.createTransaction(payload);
    auditCrmAction({
      actorId: actor.userId,
      role: actor.adminRole || actor.role,
      operation: op,
      targetId: tx?._id,
      confirmationId: record.confirmationId,
      result: 'SUCCESS',
    });
    return {
      statusCode: 201,
      data: {
        operation: op,
        message: `Transaction "${payload.name}" (₹${toMoney(payload.amount).toLocaleString('en-IN')}) recorded.`,
      },
    };
  }

  if (op === CONFIRMABLE_OPERATIONS.TX_DELETE) {
    const tx = await Transaction.findById(payload.transactionId).lean();
    if (!tx) throw createConfirmationError(404, 'Transaction not found.', 'NOT_FOUND');
    assertOptimisticTimestamp(record, tx);
    await transactionService.deleteTransaction(payload.transactionId);
    auditCrmAction({
      actorId: actor.userId,
      role: actor.adminRole || actor.role,
      operation: op,
      targetId: payload.transactionId,
      confirmationId: record.confirmationId,
      result: 'SUCCESS',
    });
    return {
      statusCode: 200,
      data: {
        operation: op,
        message: 'Transaction deleted successfully from Wallet ledger.',
      },
    };
  }

  throw createConfirmationError(400, 'Unsupported pending operation.', 'INVALID_OPERATION');
}

module.exports = {
  executeConfirmedOperation,
};
