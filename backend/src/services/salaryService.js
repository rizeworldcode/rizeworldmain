const Staff = require('../models/Staff');
const Transaction = require('../models/Transaction');
const cache = require('../utils/cache');
const {
  toMoney,
  addMoney,
  subMoney,
  sumMoney,
  clampNonNegative,
  toPaise,
  normalizeTransactionMode,
  runWithOptionalTransaction,
} = require('../utils/money');
const { createHttpError } = require('./paymentService');

const STANDARD_HOURS_PER_DAY = 8.5;
const DAYS_IN_MONTH = 30;
const EXPECTED_MONTHLY_HOURS = STANDARD_HOURS_PER_DAY * DAYS_IN_MONTH; // 255 hrs
const CALCULATION_START_DATE = new Date(2026, 6, 1); // July 1, 2026

function flushSalaryCaches() {
  cache.flushByPrefix('staff:');
  cache.flushByPrefix('transactions');
  cache.flushByPrefix('dashboard:');
}

function getCurrentSalaryCycleMonth(dateInput = new Date()) {
  const d = new Date(dateInput);
  d.setHours(0, 0, 0, 0);
  const start = new Date(CALCULATION_START_DATE);
  start.setHours(0, 0, 0, 0);
  const diffDays = Math.round((d.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return d.toLocaleString('default', { month: 'long', year: 'numeric' });
  const monthOffset = Math.floor(diffDays / 30);
  const targetDate = new Date(2026, 6 + monthOffset, 1);
  return targetDate.toLocaleString('default', { month: 'long', year: 'numeric' });
}

function parseTotalHours(str) {
  if (!str || str === '-') return 0;
  const hM = String(str).match(/(\d+)\s*h/i);
  const mM = String(str).match(/(\d+)\s*m/i);
  return (hM ? parseInt(hM[1], 10) : 0) + (mM ? parseInt(mM[1], 10) / 60 : 0);
}

function get30DaySequenceDates(year, monthIndex, createdAt = null) {
  const monthOffset = (year - 2026) * 12 + (monthIndex - 6);
  if (monthOffset < 0) return [];

  const cycleStart = new Date(CALCULATION_START_DATE);
  cycleStart.setDate(cycleStart.getDate() + monthOffset * 30);

  const dates = [];
  for (let i = 0; i < 30; i++) {
    const d = new Date(cycleStart);
    d.setDate(d.getDate() + i);
    dates.push(d);
  }

  let filtered = dates;
  if (createdAt) {
    const created = new Date(createdAt);
    created.setHours(0, 0, 0, 0);
    filtered = filtered.filter((d) => {
      const copy = new Date(d);
      copy.setHours(0, 0, 0, 0);
      return copy >= created;
    });
  }

  return filtered;
}

function getSalaryForDate(staffInfo, date) {
  const defaultSalary = toMoney(staffInfo?.monthlySalary || 0);
  const defaultJobType = staffInfo?.jobType || '';
  if (!staffInfo?.salaryRevisions || staffInfo.salaryRevisions.length === 0) {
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
      activeSalary = toMoney(rev.monthlySalary);
      activeJobType = rev.jobType || defaultJobType;
      found = true;
      break;
    }
  }

  if (!found && staffInfo.salaryRevisions.length > 0) {
    activeSalary = toMoney(staffInfo.salaryRevisions[0].monthlySalary);
    activeJobType = staffInfo.salaryRevisions[0].jobType || defaultJobType;
  }

  return { salary: activeSalary, jobType: activeJobType };
}

function getStaffAdvanceSummary(emp) {
  if (!emp || !emp.advances || emp.advances.length === 0) {
    return {
      totalGiven: 0,
      totalSettled: 0,
      pendingBalance: 0,
      pendingCount: 0,
      advances: [],
    };
  }

  let totalGiven = 0;
  let totalSettled = 0;
  let pendingBalance = 0;
  let pendingCount = 0;

  emp.advances.forEach((adv) => {
    const amt = toMoney(adv.amount || 0);
    const settled = adv.settledAmount !== undefined && adv.settledAmount !== null && adv.settledAmount !== 0
      ? toMoney(adv.settledAmount)
      : (adv.status === 'Settled' ? amt : 0);

    totalGiven = addMoney(totalGiven, amt);
    totalSettled = addMoney(totalSettled, settled);

    if (adv.status !== 'Settled') {
      const remaining = clampNonNegative(subMoney(amt, settled));
      pendingBalance = addMoney(pendingBalance, remaining);
      if (toPaise(remaining) > 0) pendingCount++;
    }
  });

  return {
    totalGiven,
    totalSettled,
    pendingBalance,
    pendingCount,
    advances: emp.advances,
  };
}

function isDailyRatedStaff(emp) {
  if (!emp) return false;
  if (emp.salaryCalculationType === 'daily' || emp.exemptClockInOut === true || emp.exemptClockInOut === 'true') {
    return true;
  }
  const role = (emp.role || '').toLowerCase();
  const dailyRoles = [
    'chef',
    'safe',
    'driver',
    'deriver',
    'maid',
    'made',
    'security',
    'guard',
    'housekeeping',
    'pantry',
    'peon',
    'cook',
  ];
  return dailyRoles.some((r) => role.includes(r));
}

function calculatePayoutForMonth(emp, monthStr, nowInput = new Date()) {
  if (!emp) {
    return {
      payout: 0,
      earnedSalary: 0,
      baseSalary: 0,
      advanceDeduction: 0,
      advanceBalanceRemaining: 0,
      totalPendingAdvance: 0,
      isPaid: false,
      paidAmount: 0,
      daysWorked: 0,
      isDailyRated: false,
      dailyRate: 0,
      presentDays: 0,
      absentDays: 0,
      halfDays: 0,
      totalCycleDays: 30,
    };
  }

  const isDaily = isDailyRatedStaff(emp);
  const now = new Date(nowInput);
  const currentCycleMonth = getCurrentSalaryCycleMonth(now);
  const targetMonth = monthStr || currentCycleMonth;
  const cleanMonth = targetMonth.replace(/\s*\(Current\)/i, '').trim();

  const baseSalary = toMoney(emp.monthlySalary || 0);
  const advanceSummary = getStaffAdvanceSummary(emp);
  const dailyRate = Math.round(baseSalary / 30);

  const match = cleanMonth.match(/([A-Za-z]+)\s+(\d+)/);
  if (!match) {
    return {
      payout: baseSalary,
      earnedSalary: baseSalary,
      baseSalary,
      advanceDeduction: 0,
      advanceBalanceRemaining: advanceSummary.pendingBalance,
      totalPendingAdvance: advanceSummary.pendingBalance,
      isPaid: false,
      paidAmount: 0,
      daysWorked: 30,
      isDailyRated: isDaily,
      dailyRate,
      presentDays: 30,
      absentDays: 0,
      halfDays: 0,
      totalCycleDays: 30,
    };
  }

  const monthName = match[1];
  const year = parseInt(match[2], 10);
  const monthIndex = new Date(Date.parse(`${monthName} 1, 2012`)).getMonth();
  const isCurrentMonth = cleanMonth === currentCycleMonth;

  const paidHistory = (emp.salaryHistory || []).find((h) => {
    const hClean = (h.month || '').replace(/\s*\(Current\)/i, '').trim();
    return hClean === cleanMonth;
  });

  const createdAt = emp.createdAt || emp.joiningDate;
  const sequenceDates = get30DaySequenceDates(year, monthIndex, createdAt);

  const todayEnd = new Date(now);
  todayEnd.setHours(23, 59, 59, 999);

  const validSequenceDates = isCurrentMonth ? sequenceDates.filter((d) => d <= todayEnd) : sequenceDates;
  const seqDateStrings = new Set(validSequenceDates.map((d) => d.toDateString()));

  if (isDaily) {
    let absentCount = 0;
    let halfDayCount = 0;
    let totalPresentCredits = 0;
    const dayCreditsMap = {};

    validSequenceDates.forEach((d) => {
      const dStr = d.toDateString();
      const attRecord = (emp.attendance || []).find((a) => new Date(a.date).toDateString() === dStr);
      const clockRec = (emp.clock || []).find((c) => new Date(c.date).toDateString() === dStr);

      const clockHrs = clockRec ? parseTotalHours(clockRec.totalHours) : null;
      const isClockHalfDay = clockRec && !clockRec.sessions?.some((s) => !s.clockOut) && clockHrs < 5;

      if (attRecord) {
        if (attRecord.status === 'Absent') {
          dayCreditsMap[dStr] = 0;
          absentCount++;
        } else if (attRecord.status === 'Half-Day' || isClockHalfDay) {
          dayCreditsMap[dStr] = 0.5;
          halfDayCount++;
        } else {
          dayCreditsMap[dStr] = 1;
        }
      } else if (isClockHalfDay) {
        dayCreditsMap[dStr] = 0.5;
        halfDayCount++;
      } else {
        dayCreditsMap[dStr] = 1;
      }
      totalPresentCredits += dayCreditsMap[dStr];
    });

    let totalPayout = 0;
    validSequenceDates.forEach((d) => {
      const dStr = d.toDateString();
      const credit = dayCreditsMap[dStr] !== undefined ? dayCreditsMap[dStr] : 1;
      const { salary: dayMonthlySalary } = getSalaryForDate(emp, d);
      const dayRate = dayMonthlySalary / 30;
      totalPayout += credit * dayRate;
    });

    const calculated = Math.round(totalPayout);
    const earnedSalary = paidHistory
      ? (paidHistory.earnedSalary ?? paidHistory.payoutSalary ?? calculated)
      : calculated;

    const advanceDeduction = paidHistory ? toMoney(paidHistory.advanceDeduction || 0) : 0;
    const payout = paidHistory
      ? toMoney(paidHistory.payoutSalary)
      : clampNonNegative(subMoney(earnedSalary, advanceDeduction));
    const advanceBalanceRemaining = paidHistory
      ? (paidHistory.advanceBalanceRemaining ?? advanceSummary.pendingBalance)
      : advanceSummary.pendingBalance;

    return {
      payout,
      earnedSalary,
      baseSalary,
      advanceDeduction,
      advanceBalanceRemaining,
      totalPendingAdvance: advanceSummary.pendingBalance,
      totalAdvancesGiven: advanceSummary.totalGiven,
      isPaid: !!paidHistory,
      paidAmount: paidHistory ? (paidHistory.payoutSalary || payout) : 0,
      daysWorked: totalPresentCredits,
      isDailyRated: true,
      dailyRate,
      presentDays: totalPresentCredits,
      absentDays: absentCount,
      halfDays: halfDayCount,
      totalCycleDays: validSequenceDates.length,
    };
  }

  const monthlyClockRecords = (emp.clock || []).filter((r) =>
    seqDateStrings.has(new Date(r.date).toDateString())
  );

  const dailyHoursMap = {};
  const creditedDates = new Set();

  monthlyClockRecords.forEach((r) => {
    const dStr = new Date(r.date).toDateString();
    const h = parseTotalHours(r.totalHours);
    let hrs = 0;
    if (h > 9) hrs = 8.5 + (h - 9);
    else if (h >= 8.5) hrs = 8.5;
    else hrs = h;
    dailyHoursMap[dStr] = hrs;
    creditedDates.add(dStr);
  });

  validSequenceDates.forEach((d) => {
    const dStr = d.toDateString();
    if (d.getDay() === 0 && !creditedDates.has(dStr)) {
      dailyHoursMap[dStr] = STANDARD_HOURS_PER_DAY;
      creditedDates.add(dStr);
    }
  });

  (emp.leaves || []).forEach((leave) => {
    const dStr = new Date(leave.date).toDateString();
    if (seqDateStrings.has(dStr) && !creditedDates.has(dStr)) {
      dailyHoursMap[dStr] = STANDARD_HOURS_PER_DAY;
      creditedDates.add(dStr);
    }
  });

  (emp.attendance || []).forEach((att) => {
    if (att.status === 'On Leave') {
      const dStr = new Date(att.date).toDateString();
      if (seqDateStrings.has(dStr) && !creditedDates.has(dStr)) {
        dailyHoursMap[dStr] = STANDARD_HOURS_PER_DAY;
        creditedDates.add(dStr);
      }
    }
  });

  const absentDays = validSequenceDates.filter((d) => {
    if (d.getDay() === 0) return false;
    return !creditedDates.has(d.toDateString());
  });

  const halfDayRecords = [];
  validSequenceDates.forEach((d) => {
    const dStr = d.toDateString();
    const cr = monthlyClockRecords.find((r) => new Date(r.date).toDateString() === dStr);
    const ar = (emp.attendance || []).find((a) => new Date(a.date).toDateString() === dStr);
    const lr = (emp.leaves || []).find((l) => new Date(l.date).toDateString() === dStr);
    if (d.getDay() === 0 || lr || ar?.status === 'On Leave') return;

    if (ar?.status === 'Half-Day') {
      halfDayRecords.push({ date: d, status: 'Half-Day' });
    } else if (cr) {
      const active = cr.sessions && cr.sessions.some((s) => !s.clockOut);
      const hrs = parseTotalHours(cr.totalHours);
      if (!active && hrs < 5) {
        halfDayRecords.push({ date: d, status: 'Half-Day' });
      }
    }
  });

  const halfDayLeaveUnits = Math.floor(halfDayRecords.length / 2);

  if (absentDays.length > 0) {
    const casualLeaveDate = absentDays[0];
    const dStr = casualLeaveDate.toDateString();
    dailyHoursMap[dStr] = STANDARD_HOURS_PER_DAY;
    creditedDates.add(dStr);
  } else if (halfDayLeaveUnits > 0) {
    const halfDayBonusHours = STANDARD_HOURS_PER_DAY / 2;
    for (let i = 0; i < 2; i++) {
      const hdDate = new Date(halfDayRecords[i].date);
      const dStr = hdDate.toDateString();
      const cr = monthlyClockRecords.find((r) => new Date(r.date).toDateString() === dStr);
      const actualHrs = cr ? parseTotalHours(cr.totalHours) : 0;
      dailyHoursMap[dStr] = Math.round((actualHrs + halfDayBonusHours) * 100) / 100;
    }
  }

  let totalPayout = 0;
  validSequenceDates.forEach((d) => {
    const dStr = d.toDateString();
    const hrs = dailyHoursMap[dStr] || 0;
    const { salary: daySalary } = getSalaryForDate(emp, d);
    const dayHourlyRate = daySalary / EXPECTED_MONTHLY_HOURS;
    totalPayout += hrs * dayHourlyRate;
  });

  const calculated = Math.round(totalPayout);
  const earnedSalary = paidHistory
    ? (paidHistory.earnedSalary ?? paidHistory.payoutSalary ?? calculated)
    : calculated;

  const advanceDeduction = paidHistory ? toMoney(paidHistory.advanceDeduction || 0) : 0;
  const payout = paidHistory
    ? toMoney(paidHistory.payoutSalary)
    : clampNonNegative(subMoney(earnedSalary, advanceDeduction));
  const advanceBalanceRemaining = paidHistory
    ? (paidHistory.advanceBalanceRemaining ?? advanceSummary.pendingBalance)
    : advanceSummary.pendingBalance;

  return {
    payout,
    earnedSalary,
    baseSalary,
    advanceDeduction,
    advanceBalanceRemaining,
    totalPendingAdvance: advanceSummary.pendingBalance,
    totalAdvancesGiven: advanceSummary.totalGiven,
    isPaid: !!paidHistory,
    paidAmount: paidHistory ? (paidHistory.payoutSalary || payout) : 0,
    daysWorked: monthlyClockRecords.length,
    isDailyRated: false,
    dailyRate,
    presentDays: Math.max(0, validSequenceDates.length - absentDays.length - halfDayRecords.length),
    absentDays: absentDays.length,
    halfDays: halfDayRecords.length,
    totalCycleDays: validSequenceDates.length,
  };
}

function getAvailableSalaryMonths(staffList = [], nowInput = new Date()) {
  const now = new Date(nowInput);
  const currentMonthName = getCurrentSalaryCycleMonth(now);
  const months = new Set();
  months.add(currentMonthName);

  const addDateMonth = (dateInput) => {
    if (!dateInput) return;
    const d = new Date(dateInput);
    if (Number.isNaN(d.getTime())) return;
    d.setHours(0, 0, 0, 0);
    const start = new Date(CALCULATION_START_DATE);
    start.setHours(0, 0, 0, 0);
    const diffDays = Math.round((d.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays < 0) return;
    const monthOffset = Math.floor(diffDays / 30);
    const targetDate = new Date(2026, 6 + monthOffset, 1);
    months.add(targetDate.toLocaleString('default', { month: 'long', year: 'numeric' }));
  };

  (staffList || []).forEach((emp) => {
    (emp.clock || []).forEach((r) => addDateMonth(r.date));
    (emp.salaryHistory || []).forEach((h) => {
      if (h.month) months.add(h.month.replace(/\s*\(Current\)/i, '').trim());
    });
    (emp.attendance || []).forEach((a) => addDateMonth(a.date));
    (emp.leaves || []).forEach((l) => addDateMonth(l.date));
  });

  for (let i = 0; i < 6; i++) {
    const cycleDate = new Date(now);
    cycleDate.setDate(cycleDate.getDate() - i * 30);
    if (cycleDate >= CALCULATION_START_DATE) {
      months.add(getCurrentSalaryCycleMonth(cycleDate));
    }
  }

  return Array.from(months)
    .filter((mStr) => {
      const match = mStr.match(/([A-Za-z]+)\s+(\d+)/);
      if (!match) return false;
      const mName = match[1];
      const yr = parseInt(match[2], 10);
      const mIdx = new Date(Date.parse(`${mName} 1, 2012`)).getMonth();
      return yr > 2026 || (yr === 2026 && mIdx >= 6);
    })
    .sort((a, b) => {
      const dateA = new Date(Date.parse(`${a} 1`));
      const dateB = new Date(Date.parse(`${b} 1`));
      return dateB.getTime() - dateA.getTime();
    });
}

function getMonthlySalarySummary(staffList = [], monthStr, nowInput = new Date()) {
  const now = new Date(nowInput);
  const currentCycleMonth = getCurrentSalaryCycleMonth(now);
  const targetMonth = monthStr || currentCycleMonth;
  const cleanMonth = targetMonth.replace(/\s*\(Current\)/i, '').trim();

  let totalPayable = 0;
  let totalBase = 0;
  let totalPaid = 0;
  let paidCount = 0;
  let pendingCount = 0;

  const activeStaff = (staffList || []).filter((s) => !s.isRemoved);

  activeStaff.forEach((emp) => {
    const res = calculatePayoutForMonth(emp, cleanMonth, now);
    totalPayable = addMoney(totalPayable, res.payout);
    totalBase = addMoney(totalBase, res.baseSalary);
    if (res.isPaid) {
      totalPaid = addMoney(totalPaid, res.paidAmount);
      paidCount++;
    } else {
      pendingCount++;
    }
  });

  const totalPending = clampNonNegative(subMoney(totalPayable, totalPaid));

  return {
    month: cleanMonth,
    totalPayable,
    totalBase,
    totalPaid,
    totalPending,
    staffCount: activeStaff.length,
    paidCount,
    pendingCount,
    isFullyPaid: activeStaff.length > 0 && paidCount === activeStaff.length,
  };
}

/**
 * Fetch salary sheet payload for admin view. Preserves response shape { count, totalPayroll, data }.
 */
async function getSalarySheetData() {
  return cache.fetchOrCompute(
    'staff:salary-sheet',
    async () => {
      const staff = await Staff.find({ isRemoved: { $ne: true } })
        .select(
          'name employeeId department role jobType monthlySalary joiningDate clock attendance leaves createdAt salaryRevisions salaryHistory advances salaryCalculationType exemptClockInOut salaryStatus'
        )
        .sort({ department: 1, name: 1 })
        .lean();

      const totalPayroll = sumMoney(staff, (s) => s.monthlySalary || 0);

      return {
        count: staff.length,
        totalPayroll,
        data: staff,
      };
    },
    60
  );
}

/**
 * Record an advance payment for staff and create its linked advance_payment Transaction.
 */
async function addAdvance(staffId, payload = {}) {
  const { amount, date, reason, mode, method, utrNumber, notes } = payload;
  const numAmount = toMoney(amount);

  if (!Number.isFinite(Number(amount)) || toPaise(numAmount) <= 0) {
    throw createHttpError(400, 'Please provide a valid advance amount greater than 0.');
  }

  let savedTxId = null;
  let staffSnapshotAdvancesLength = null;

  const { result: staff } = await runWithOptionalTransaction(
    async (session) => {
      let query = Staff.findById(staffId);
      if (session && typeof query?.session === 'function') query = query.session(session);
      const doc = await query;
      if (!doc) {
        throw createHttpError(404, 'Staff member not found.');
      }

      if (!doc.advances) doc.advances = [];
      staffSnapshotAdvancesLength = doc.advances.length;

      const normalizedMode = mode ? normalizeTransactionMode(mode) : 'online';
      const resolvedMethod = method || (normalizedMode === 'cash' ? 'cash' : 'phonepe');

      const newAdvance = {
        amount: numAmount,
        date: date ? new Date(date) : new Date(),
        reason: reason || 'Advance Salary / Payment',
        mode: normalizedMode,
        method: resolvedMethod,
        utrNumber: utrNumber || '',
        status: 'Pending',
        settledInMonth: null,
        settledAmount: 0,
        settledAt: null,
        notes: notes || '',
        createdAt: new Date(),
      };

      doc.advances.push(newAdvance);
      await doc.save(session ? { session } : undefined);

      const txPayload = {
        type: 'advance_payment',
        name: doc.name,
        amount: numAmount,
        date: newAdvance.date,
        mode: newAdvance.mode,
        method: newAdvance.method === 'other' ? (newAdvance.mode === 'cash' ? 'cash' : 'bank_transfer') : newAdvance.method,
        utrNumber: newAdvance.utrNumber,
        referenceId: doc._id,
        referenceModel: 'Staff',
        description: `Advance payment to ${doc.name} (${doc.employeeId}) - ${reason || 'Advance pay'}`,
      };

      if (session) {
        const created = await Transaction.create([txPayload], { session });
        savedTxId = created?.[0]?._id;
      } else {
        try {
          const created = await Transaction.create(txPayload);
          savedTxId = created?._id;
        } catch (txErr) {
          console.error('Error recording transaction for staff advance:', txErr);
        }
      }

      return doc;
    },
    {
      compensate: async () => {
        if (savedTxId) {
          await Transaction.findByIdAndDelete(savedTxId).catch(() => {});
        }
        if (staffSnapshotAdvancesLength !== null) {
          const rollbackDoc = await Staff.findById(staffId).catch(() => null);
          if (rollbackDoc && Array.isArray(rollbackDoc.advances) && rollbackDoc.advances.length > staffSnapshotAdvancesLength) {
            rollbackDoc.advances = rollbackDoc.advances.slice(0, staffSnapshotAdvancesLength);
            await rollbackDoc.save().catch(() => {});
          }
        }
      },
    }
  );

  flushSalaryCaches();
  return staff;
}

async function deleteAdvance(staffId, advanceId) {
  const { result: staff } = await runWithOptionalTransaction(async (session) => {
    let query = Staff.findById(staffId);
    if (session && typeof query?.session === 'function') query = query.session(session);
    const doc = await query;
    if (!doc) {
      throw createHttpError(404, 'Staff not found');
    }

    const advIndex = (doc.advances || []).findIndex((a) => String(a._id) === String(advanceId));
    if (advIndex === -1) {
      throw createHttpError(404, 'Advance record not found');
    }

    const advanceToDelete = doc.advances[advIndex];
    doc.advances.splice(advIndex, 1);
    await doc.save(session ? { session } : undefined);

    const txFilter = {
      referenceId: doc._id,
      type: 'advance_payment',
      amount: advanceToDelete.amount,
    };

    if (session) {
      await Transaction.deleteMany(txFilter, { session });
    } else {
      try {
        await Transaction.deleteMany(txFilter);
      } catch (txErr) {
        console.warn('Could not remove advance transaction:', txErr);
      }
    }

    return doc;
  });

  flushSalaryCaches();
  return staff;
}

async function updateAdvance(staffId, advanceId, payload = {}) {
  const { status, notes, reason } = payload;
  const staff = await Staff.findById(staffId);
  if (!staff) {
    throw createHttpError(404, 'Staff not found');
  }

  const advance = (staff.advances || []).find((a) => String(a._id) === String(advanceId));
  if (!advance) {
    throw createHttpError(404, 'Advance record not found');
  }

  if (status) advance.status = status;
  if (notes !== undefined) advance.notes = notes;
  if (reason !== undefined) advance.reason = reason;

  await staff.save();
  cache.flushByPrefix('staff:');
  return staff;
}

/**
 * Clear monthly salary, settle pending advances FIFO, update salaryHistory, and record salary Transaction.
 */
async function clearSalary(staffId, payload = {}) {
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
    utrNumber,
  } = payload;

  const { result: staff } = await runWithOptionalTransaction(async (session) => {
    let query = Staff.findById(staffId);
    if (session && typeof query?.session === 'function') query = query.session(session);
    const doc = await query;
    if (!doc) {
      throw createHttpError(404, 'Staff not found');
    }

    const numAdvanceDeduction = clampNonNegative(advanceDeduction || 0);
    // Use canonical computed earnedSalary as fallback when not explicitly provided
    const computedFallback =
      earnedSalary === undefined && payoutSalary === undefined && baseSalary === undefined
        ? calculatePayoutForMonth(doc, month).earnedSalary
        : baseSalary;

    const grossEarned = toMoney(
      earnedSalary !== undefined ? earnedSalary : (payoutSalary ?? computedFallback ?? doc.monthlySalary ?? 0)
    );
    const finalPayout = clampNonNegative(
      payoutSalary !== undefined ? payoutSalary : subMoney(grossEarned, numAdvanceDeduction)
    );

    let remainingToSettle = numAdvanceDeduction;
    if (doc.advances && doc.advances.length > 0 && toPaise(remainingToSettle) > 0) {
      for (const adv of doc.advances) {
        if (toPaise(remainingToSettle) <= 0) break;
        if (adv.status !== 'Settled') {
          const advAmt = toMoney(adv.amount || 0);
          const advSettled = toMoney(adv.settledAmount || 0);
          const unpaidOnThisAdv = subMoney(advAmt, advSettled);
          if (toPaise(unpaidOnThisAdv) > 0) {
            const settleFromThis = Math.min(unpaidOnThisAdv, remainingToSettle);
            adv.settledAmount = addMoney(advSettled, settleFromThis);
            adv.settledInMonth = month;
            adv.settledAt = new Date();
            adv.status = toPaise(adv.settledAmount) >= toPaise(advAmt) ? 'Settled' : 'Pending';
            remainingToSettle = subMoney(remainingToSettle, settleFromThis);
          }
        }
      }
    }

    const activeAdvanceBalance = getStaffAdvanceSummary(doc).pendingBalance;

    doc.salaryStatus = 'Paid';
    if (!doc.salaryHistory) doc.salaryHistory = [];

    const cleanMonth = (month || '').replace(/\s*\(Current\)/i, '').trim();
    doc.salaryHistory = doc.salaryHistory.filter((h) => {
      const hClean = (h.month || '').replace(/\s*\(Current\)/i, '').trim();
      return hClean !== cleanMonth;
    });

    const resolvedMethod = method === 'cash' ? 'cash' : (method || 'phonepe');

    doc.salaryHistory.push({
      month,
      baseSalary: toMoney(baseSalary) || toMoney(doc.monthlySalary),
      earnedSalary: grossEarned,
      advanceDeduction: numAdvanceDeduction,
      payoutSalary: finalPayout,
      advanceBalanceRemaining: activeAdvanceBalance,
      totalLeaves,
      totalHalfDays,
      casualLeavesUsed:
        typeof casualLeaveUsed === 'number'
          ? casualLeaveUsed
          : casualLeaveUsed === 'Yes' || casualLeaveUsed === true
            ? 1
            : 0,
      paidAt: new Date(),
      mode,
      method: resolvedMethod,
      utrNumber,
    });

    await doc.save(session ? { session } : undefined);

    const txPayload = {
      type: 'salary',
      name: doc.name,
      amount: finalPayout,
      date: new Date(),
      mode,
      method: resolvedMethod,
      utrNumber,
      referenceId: doc._id,
      referenceModel: 'Staff',
      description: `Salary payment for ${month}${numAdvanceDeduction > 0 ? ` (after ₹${numAdvanceDeduction} advance deduction)` : ''}`,
    };

    if (session) {
      await Transaction.create([txPayload], { session });
    } else {
      try {
        await Transaction.create(txPayload);
      } catch (txErr) {
        console.error('Error creating salary transaction:', txErr);
      }
    }

    return doc;
  });

  flushSalaryCaches();
  return staff;
}

/**
 * Revert salary clearance for a month, reset any advances settled in that month,
 * and delete the corresponding salary Transaction.
 */
async function revertSalary(staffId, payload = {}) {
  const { month } = payload;
  const cleanTargetMonth = month ? String(month).replace(/\s*\(Current\)/i, '').trim() : '';

  const { result: staff } = await runWithOptionalTransaction(async (session) => {
    let query = Staff.findById(staffId);
    if (session && typeof query?.session === 'function') query = query.session(session);
    const doc = await query;
    if (!doc) {
      throw createHttpError(404, 'Staff not found');
    }

    if (doc.advances && doc.advances.length > 0) {
      doc.advances.forEach((adv) => {
        const advMonthClean = (adv.settledInMonth || '').replace(/\s*\(Current\)/i, '').trim();
        if (advMonthClean === cleanTargetMonth) {
          adv.status = 'Pending';
          adv.settledAmount = 0;
          adv.settledInMonth = null;
          adv.settledAt = null;
        }
      });
    }

    doc.salaryHistory = (doc.salaryHistory || []).filter((h) => {
      const hClean = h.month ? h.month.replace(/\s*\(Current\)/i, '').trim() : '';
      return hClean !== cleanTargetMonth;
    });
    doc.salaryStatus = 'Pending';

    await doc.save(session ? { session } : undefined);

    const escapedMonth = cleanTargetMonth.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const txFilter = {
      referenceId: doc._id,
      type: 'salary',
      description: { $regex: escapedMonth, $options: 'i' },
    };

    if (session) {
      await Transaction.deleteMany(txFilter, { session });
    } else {
      try {
        await Transaction.deleteMany(txFilter);
      } catch (txErr) {
        console.error('Error deleting transaction for reverted salary:', txErr);
      }
    }

    return doc;
  });

  flushSalaryCaches();
  return staff;
}

module.exports = {
  STANDARD_HOURS_PER_DAY,
  DAYS_IN_MONTH,
  EXPECTED_MONTHLY_HOURS,
  CALCULATION_START_DATE,
  getCurrentSalaryCycleMonth,
  parseTotalHours,
  get30DaySequenceDates,
  getSalaryForDate,
  getStaffAdvanceSummary,
  isDailyRatedStaff,
  calculatePayoutForMonth,
  getAvailableSalaryMonths,
  getMonthlySalarySummary,
  getSalarySheetData,
  addAdvance,
  deleteAdvance,
  updateAdvance,
  clearSalary,
  revertSalary,
};
