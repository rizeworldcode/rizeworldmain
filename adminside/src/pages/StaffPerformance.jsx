import { useState, useEffect, useMemo } from 'react';
import { getAllStaff, getStaffById, verifySalarySheetPassword, BASE_URL } from '../api';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowLeft,
  TrendingUp,
  Clock,
  AlertCircle,
  IndianRupee,
  Briefcase,
  Mail,
  Phone,
  User,
  Edit3,
  X,
  Save,
  Upload,
  Trash2,
  Calendar,
  LogIn,
  LogOut,
  CheckCircle2,
  Download,
  Lock,
  Unlock,
  Eye,
  EyeOff,
  ShieldAlert,
  RefreshCw,
  Camera,
  Maximize2,
  HandCoins,
  Wallet,
  Receipt
} from 'lucide-react';
import { getStaffAdvanceSummary, isDailyRatedStaff, getCurrentSalaryCycleMonth } from '../utils/salaryCalculator';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';

const PREDEFINED_ROLES = [
  'HR', 
  'Client Support', 
  'Admin', 
  'Data Analyst', 
  'Sales Team', 
  'Counselor',
  'Chef', 
  'Driver', 
  'Maid', 
  'Security / Guard', 
  'Housekeeping', 
  'Pantry'
];

const DAILY_AUTO_ROLES = ['chef', 'driver', 'maid', 'security', 'guard', 'housekeeping', 'pantry', 'peon', 'cook', 'safe', 'deriver', 'made'];

// Helper functions for time calculation
const calculateTotalMinutesFromDuration = (durationStr) => {
  if (durationStr === '-') return 0;
  const match = durationStr.match(/(\d+)h (\d+)m/);
  if (match) {
    const hours = parseInt(match[1]);
    const minutes = parseInt(match[2]);
    return hours * 60 + minutes;
  }
  return 0;
};

const formatHoursMinutes = (totalMinutes) => {
  const rounded = Math.round(totalMinutes);
  const hours = Math.floor(rounded / 60);
  const minutes = rounded % 60;
  return `${hours}h ${minutes}m`;
};

const calculateCurrentMonthTotalHours = (clockRecords) => {
  const now = new Date();
  const currentMonth = now.getMonth();
  const currentYear = now.getFullYear();
  let totalMinutes = 0;
  
  clockRecords.forEach(record => {
    const recordDate = new Date(record.date);
    if (recordDate.getMonth() === currentMonth && recordDate.getFullYear() === currentYear) {
      if (record.totalHours && record.totalHours !== '-') {
        totalMinutes += calculateTotalMinutesFromDuration(record.totalHours);
      }
    }
  });
  
  return totalMinutes;
};

const getCurrentMonthExpectedHours = () => {
  const now = new Date();
  const daysPassed = now.getDate(); // Current day of month = days passed so far
  // Assuming 8.5 hours per day (8h 30m)
  return daysPassed * 8.5 * 60;
};

const getTodayDateString = () => {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getLocalDateString = (dateInput) => {
  if (!dateInput) return '';
  return new Date(dateInput).toDateString();
};

const getLocalDateStringFromInput = (dateInputStr) => {
  if (!dateInputStr) return '';
  const [year, month, day] = dateInputStr.split('-').map(Number);
  return new Date(year, month - 1, day).toDateString();
};

const formatSelectedDateNice = (dateInputStr) => {
  if (!dateInputStr) return '';
  const [year, month, day] = dateInputStr.split('-').map(Number);
  const d = new Date(year, month - 1, day);
  return d.toLocaleDateString('default', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
};

const CALCULATION_START_DATE = new Date(2026, 6, 1); // July 1, 2026

// Helper to calculate exact 30-day sequence dates for any given month (year, monthIndex)
// Rule:
// - Payout cycle is strictly a 30-day circle.
// - If the previous month had 31 days (Jan, Mar, May, Jul, Aug, Oct, Dec), Day 31 of the previous month rolls over as Day 1 of the current month cycle.
//   Cycle dates: Day 31 of prev month + Days 1..29 of current month = 30 days total.
// - If the previous month did not have 31 days (Feb, Apr, Jun, Sep, Nov), cycle dates are Days 1..30 of current month (or up to last day if Feb).
// - Day 31 of current month (if current month has 31 days) rolls over to next month's cycle.
const get30DaySequenceDates = (year, monthIndex, createdAt = null) => {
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
    filtered = filtered.filter(d => {
      const copy = new Date(d);
      copy.setHours(0, 0, 0, 0);
      return copy >= created;
    });
  }

  return filtered;
};

const getSalaryForDate = (staffInfo, date) => {
  const defaultSalary = staffInfo?.monthlySalary || 0;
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

const parseTotalHours = (str) => {
  if (!str || str === '-') return 0;
  const h = str.match(/(\d+)\s*h/i);
  const m = str.match(/(\d+)\s*m/i);
  return (h ? parseInt(h[1], 10) : 0) + (m ? parseInt(m[1], 10) / 60 : 0);
};

const calculatePayoutForMonth = (staffInfo, year, monthIndex, paidHistory = null) => {
  if (!staffInfo) return null;
  const baseSalary = paidHistory ? paidHistory.baseSalary : (staffInfo.monthlySalary || 0);
  const STANDARD_HOURS_PER_DAY = 8.5;
  const EXPECTED_MONTHLY_HOURS = STANDARD_HOURS_PER_DAY * 30; // 255 hrs
  const hourlyRate = baseSalary / EXPECTED_MONTHLY_HOURS;
  const isDaily = isDailyRatedStaff(staffInfo);
  const dailyRate = Math.round(baseSalary / 30);

  const today = new Date();
  const currentCycleMonth = getCurrentSalaryCycleMonth(today);
  const currentMonthDate = new Date(year, monthIndex, 1);
  const targetMonthStr = currentMonthDate.toLocaleString('default', { month: 'long', year: 'numeric' });
  const isCurrentMonth = targetMonthStr === currentCycleMonth;

  const createdAt = staffInfo.createdAt || staffInfo.joiningDate;
  const sequenceDates = get30DaySequenceDates(year, monthIndex, createdAt);
  
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);

  const validSequenceDates = isCurrentMonth
    ? sequenceDates.filter(d => d <= todayEnd)
    : sequenceDates;

  const seqDateStrings = new Set(validSequenceDates.map(d => d.toDateString()));

  // -----------------------------------------------------------------
  // Handle Daily-Rated Staff (Chef, Driver, Maid, etc. - Auto-Present)
  // -----------------------------------------------------------------
  if (isDaily) {
    let absentCount = 0;
    let halfDayCount = 0;
    let totalPresentCredits = 0;
    const dayCreditsMap = {};

    validSequenceDates.forEach(d => {
      const dStr = d.toDateString();
      const attRecord = (staffInfo.attendance || []).find(a => new Date(a.date).toDateString() === dStr);
      const clockRec = (staffInfo.clock || []).find(c => new Date(c.date).toDateString() === dStr);

      const clockHrs = clockRec ? parseTotalHours(clockRec.totalHours) : null;
      const isClockHalfDay = clockRec && !clockRec.sessions?.some(s => !s.clockOut) && clockHrs < 5;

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
        // Auto-present default
        dayCreditsMap[dStr] = 1;
      }
      totalPresentCredits += dayCreditsMap[dStr];
    });

    let calculatedPayout = 0;
    validSequenceDates.forEach(d => {
      const dStr = d.toDateString();
      const credit = dayCreditsMap[dStr] !== undefined ? dayCreditsMap[dStr] : 1;
      const { salary: dayMonthlySalary } = getSalaryForDate(staffInfo, d);
      const dayRate = dayMonthlySalary / 30;
      calculatedPayout += credit * dayRate;
    });

    calculatedPayout = Math.round(calculatedPayout);
    const advanceDeduction = paidHistory ? (paidHistory.advanceDeduction || 0) : 0;
    const earnedSalary = paidHistory ? (paidHistory.earnedSalary ?? paidHistory.baseSalary ?? calculatedPayout) : calculatedPayout;
    const finalPayout = paidHistory ? paidHistory.payoutSalary : Math.max(0, earnedSalary - advanceDeduction);
    const advanceBalanceRemaining = paidHistory ? (paidHistory.advanceBalanceRemaining ?? 0) : 0;
    const deduction = Math.max(0, baseSalary - finalPayout);

    const daysToCount = validSequenceDates.length;
    const expectedMinutes = daysToCount * 8 * 60;
    const actualMinutes = totalPresentCredits * 8 * 60;
    const attendancePercentage = Math.round((totalPresentCredits / (daysToCount || 1)) * 100);

    return {
      expectedMinutes,
      actualMinutes,
      differenceMinutes: 0,
      daysToCount,
      isCurrentMonth,
      presents: totalPresentCredits,
      daysWorked: totalPresentCredits,
      leaves: absentCount,
      fullLeaves: absentCount,
      halfDays: halfDayCount,
      casualLeaveUsed: false,
      deduction,
      earnedSalary,
      advanceDeduction,
      advanceBalanceRemaining,
      finalPayout,
      payout: finalPayout,
      attendancePercentage: Math.min(100, attendancePercentage),
      totalHoursWorked: totalPresentCredits * 8,
      hourlyRate: Math.round((baseSalary / 240) * 100) / 100,
      dailyRate,
      isDailyRated: true,
      baseSalary,
      sequenceDates
    };
  }

  // -----------------------------------------------------------------
  // Handle Hourly / Clock-In Based Staff
  // -----------------------------------------------------------------
  const monthlyClockRecords = (staffInfo.clock || []).filter(r => {
    return seqDateStrings.has(new Date(r.date).toDateString());
  });

  const dailyHoursMap = {};
  const creditedDates = new Set();

  monthlyClockRecords.forEach(r => {
    const dStr = new Date(r.date).toDateString();
    const actualHrs = parseTotalHours(r.totalHours);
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

  validSequenceDates.forEach(d => {
    const dStr = d.toDateString();
    if (d.getDay() === 0 && !creditedDates.has(dStr)) {
      dailyHoursMap[dStr] = STANDARD_HOURS_PER_DAY;
      creditedDates.add(dStr);
    }
  });

  (staffInfo.leaves || []).forEach(leave => {
    const ld = new Date(leave.date);
    const ldStr = ld.toDateString();
    if (seqDateStrings.has(ldStr) && !creditedDates.has(ldStr)) {
      dailyHoursMap[ldStr] = STANDARD_HOURS_PER_DAY;
      creditedDates.add(ldStr);
    }
  });

  (staffInfo.attendance || []).forEach(att => {
    if (att.status === 'On Leave') {
      const ad = new Date(att.date);
      const adStr = ad.toDateString();
      if (seqDateStrings.has(adStr) && !creditedDates.has(adStr)) {
        dailyHoursMap[adStr] = STANDARD_HOURS_PER_DAY;
        creditedDates.add(adStr);
      }
    }
  });

  const absentDaysList = validSequenceDates.filter(d => {
    if (d.getDay() === 0) return false;
    return !creditedDates.has(d.toDateString());
  });

  const halfDayRecords = [];
  validSequenceDates.forEach(d => {
    const dStr = d.toDateString();
    const cr = monthlyClockRecords.find(r => new Date(r.date).toDateString() === dStr);
    const ar = (staffInfo.attendance || []).find(a => new Date(a.date).toDateString() === dStr);
    const lr = (staffInfo.leaves || []).find(l => new Date(l.date).toDateString() === dStr);
    if (d.getDay() === 0 || lr || ar?.status === 'On Leave') return;

    if (ar?.status === 'Half-Day') {
      halfDayRecords.push({ date: d, status: 'Half-Day' });
    } else if (cr) {
      const active = cr.sessions && cr.sessions.some(s => !s.clockOut);
      const hrs = parseTotalHours(cr.totalHours);
      if (!active && hrs < 5) {
        halfDayRecords.push({ date: d, status: 'Half-Day' });
      }
    }
  });
  const halfDayLeaveUnits = Math.floor(halfDayRecords.length / 2);

  let casualLeaveUsed = false;
  if (absentDaysList.length > 0) {
    const casualLeaveDate = absentDaysList[0];
    const dStr = casualLeaveDate.toDateString();
    dailyHoursMap[dStr] = STANDARD_HOURS_PER_DAY;
    creditedDates.add(dStr);
    casualLeaveUsed = true;
  } else if (halfDayLeaveUnits > 0) {
    const halfDayBonusHours = STANDARD_HOURS_PER_DAY / 2; // 4.25h per half day = total 8.5h added across both half days
    for (let i = 0; i < 2; i++) {
      const hdDate = new Date(halfDayRecords[i].date);
      const dStr = hdDate.toDateString();
      const cr = monthlyClockRecords.find(r => new Date(r.date).toDateString() === dStr);
      const actualHrs = cr ? parseTotalHours(cr.totalHours) : 0;
      dailyHoursMap[dStr] = Math.round((actualHrs + halfDayBonusHours) * 100) / 100;
    }
    casualLeaveUsed = true;
  }

  let calculatedPayout = 0;
  let totalHoursWorked = 0;

  validSequenceDates.forEach(d => {
    const dStr = d.toDateString();
    const hrs = dailyHoursMap[dStr] || 0;
    totalHoursWorked += hrs;
    const { salary: daySalary } = getSalaryForDate(staffInfo, d);
    const dayHourlyRate = daySalary / EXPECTED_MONTHLY_HOURS;
    calculatedPayout += hrs * dayHourlyRate;
  });

  calculatedPayout = Math.round(calculatedPayout);

  const fullPresents = monthlyClockRecords.filter(r => {
    const active = r.sessions && r.sessions.some(s => !s.clockOut);
    if (active) return true;
    const hrs = parseTotalHours(r.totalHours);
    const dStr = new Date(r.date).toDateString();
    const ar = (staffInfo.attendance || []).find(a => new Date(a.date).toDateString() === dStr);
    return hrs >= 5 && ar?.status !== 'Half-Day';
  }).length;
  const presents = fullPresents;
  const fullLeaves = Math.max(0, absentDaysList.length - (casualLeaveUsed && absentDaysList.length > 0 ? 1 : 0));
  const advanceDeduction = paidHistory ? (paidHistory.advanceDeduction || 0) : 0;
  const earnedSalary = paidHistory ? (paidHistory.earnedSalary ?? paidHistory.baseSalary ?? calculatedPayout) : calculatedPayout;
  const finalPayout = paidHistory ? paidHistory.payoutSalary : Math.max(0, earnedSalary - advanceDeduction);
  const advanceBalanceRemaining = paidHistory ? (paidHistory.advanceBalanceRemaining ?? 0) : 0;
  const deduction = Math.max(0, baseSalary - finalPayout);

  const daysToCount = validSequenceDates.length;
  const expectedMinutes = daysToCount * STANDARD_HOURS_PER_DAY * 60;
  const actualMinutes = totalHoursWorked * 60;
  const differenceMinutes = actualMinutes - expectedMinutes;
  const attendancePercentage = Math.round((totalHoursWorked / (daysToCount * STANDARD_HOURS_PER_DAY || 1)) * 100);

  return {
    expectedMinutes,
    actualMinutes,
    differenceMinutes,
    daysToCount,
    isCurrentMonth,
    presents,
    daysWorked: monthlyClockRecords.length,
    leaves: fullLeaves,
    fullLeaves,
    halfDays: halfDayRecords.length,
    casualLeaveUsed: !!casualLeaveUsed,
    deduction,
    earnedSalary,
    advanceDeduction,
    advanceBalanceRemaining,
    finalPayout,
    payout: finalPayout,
    attendancePercentage: Math.min(100, attendancePercentage),
    totalHoursWorked: Math.round(totalHoursWorked * 100) / 100,
    hourlyRate: Math.round(hourlyRate * 100) / 100,
    dailyRate,
    isDailyRated: false,
    baseSalary,
    sequenceDates
  };
};

const calculateDetailedMonthData = (staff, monthStr) => {
  if (!staff || !monthStr) return null;
  const cleanMonth = monthStr.replace(/\s*\(Current\)/i, '').trim();

  const paidHistory = (staff.salaryHistory || []).find(h => {
    const hCleaned = h.month.replace(/\s*\(Current\)/i, '').trim();
    return hCleaned === cleanMonth;
  });

  const match = cleanMonth.match(/([A-Za-z]+)\s+(\d+)/);
  if (!match) return null;
  const monthName = match[1];
  const year = parseInt(match[2]);
  const monthIndex = new Date(Date.parse(monthName + " 1, 2012")).getMonth();

  return calculatePayoutForMonth(staff, year, monthIndex, paidHistory);
};

const calculateMonthPerformance = (staff, monthStr) => {
  return calculateDetailedMonthData(staff, monthStr);
};

const calculateMonthMetrics = (staff, monthStr) => {
  return calculateDetailedMonthData(staff, monthStr);
};

const htmlToPDF = async (html, filename) => {
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed; top:-9999px; left:-9999px; width:794px; height:1123px; border:none;';
  document.body.appendChild(iframe);
  iframe.contentDocument.open();
  iframe.contentDocument.write(html);
  iframe.contentDocument.close();
  await new Promise(resolve => setTimeout(resolve, 1000));
  try {
    const canvas = await html2canvas(iframe.contentDocument.body, {
      scale: 2,
      useCORS: true,
      allowTaint: true,
      backgroundColor: '#ffffff',
      width: 794,
      windowWidth: 794,
    });
    const imgData = canvas.toDataURL('image/jpeg', 0.95);
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pdfWidth = pdf.internal.pageSize.getWidth();
    const pdfHeight = pdf.internal.pageSize.getHeight();
    const imgHeight = (canvas.height * pdfWidth) / canvas.width;
    let yOffset = 0;
    while (yOffset < imgHeight) {
      if (yOffset > 0) pdf.addPage();
      pdf.addImage(imgData, 'JPEG', 0, -yOffset, pdfWidth, imgHeight);
      yOffset += pdfHeight;
    }
    pdf.save(filename);
  } finally {
    document.body.removeChild(iframe);
  }
};

const generateMonthlyReportHTML = (staff, selectedMonthStr) => {
  const monthReport = calculateMonthMetrics(staff, selectedMonthStr);
  const match = selectedMonthStr.match(/([A-Za-z]+)\s+(\d+)/);
  const monthName = match ? match[1] : '';
  const year = match ? parseInt(match[2]) : new Date().getFullYear();
  const monthIndex = new Date(Date.parse(monthName + " 1, 2012")).getMonth();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();

  // Generate Daily Logs HTML
  let dailyRowsHTML = '';
  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(year, monthIndex, day);
    const dateStr = d.toDateString();
    
    // Format date in YYYY-MM-DD
    const yStr = d.getFullYear();
    const mStr = String(d.getMonth() + 1).padStart(2, '0');
    const dStr = String(d.getDate()).padStart(2, '0');
    const dateYYYYMMDD = `${yStr}-${mStr}-${dStr}`;

    // Stop listing future dates beyond today if it's the current month
    const today = new Date();
    today.setHours(0,0,0,0);
    if (d > today) break;

    const clockRecord = (staff.clock || []).find(r => new Date(r.date).toDateString() === dateStr);
    const attRecord = (staff.attendance || []).find(a => new Date(a.date).toDateString() === dateStr);
    const leaveRecord = (staff.leaves || []).find(l => new Date(l.date).toDateString() === dateStr);
    const workRecord = (staff.work || []).find(w => new Date(w.date).toDateString() === dateStr);
    
    const isSunday = d.getDay() === 0;

    let status = 'Absent';
    let statusClass = 'color: #ef4444; font-weight: bold;'; // absent = red
    
    if (clockRecord) {
      const active = clockRecord.sessions.some(s => !s.clockOut);
      const clockHrs = parseTotalHours(clockRecord.totalHours);
      const isHalfDay = !active && (clockHrs < 5 || attRecord?.status === 'Half-Day');
      status = active ? 'Active' : (isHalfDay ? 'Half-Day' : (attRecord?.status || 'Present'));
      statusClass = isHalfDay ? 'color: #f59e0b; font-weight: bold;' : 'color: #10b981; font-weight: bold;';
    } else if (isSunday) {
      status = 'Sunday (Holiday)';
      statusClass = 'color: #3b82f6; font-weight: bold;';
    } else if (leaveRecord) {
      status = `Leave (${leaveRecord.type || 'Casual'})`;
      statusClass = 'color: #8b5cf6; font-weight: bold;';
    } else if (attRecord) {
      status = attRecord.status;
      if (status === 'On Leave') statusClass = 'color: #8b5cf6; font-weight: bold;';
      else if (status === 'Half-Day') statusClass = 'color: #f59e0b; font-weight: bold;';
      else if (status === 'Present') statusClass = 'color: #10b981; font-weight: bold;';
    }

    // Satisfaction Zone (Red / Yellow / Green)
    const satRecord = (staff.satisfactionHistory || []).find(s => s.date === dateYYYYMMDD);
    let satisfactionLevel = satRecord ? satRecord.level : null;
    const todayStr = new Date().toISOString().split('T')[0];
    if (!satisfactionLevel && dateYYYYMMDD === todayStr && staff.todaySatisfaction && staff.todaySatisfaction !== 'none') {
      satisfactionLevel = staff.todaySatisfaction;
    }

    let satisfactionHTML = '<span style="color:#9ca3af; font-size:10px;">-</span>';
    if (satisfactionLevel === 'red') {
      satisfactionHTML = '<span style="background:#fef2f2; color:#dc2626; border:1px solid #fca5a5; padding:2px 6px; border-radius:4px; font-weight:bold; font-size:10px; display:inline-block;">🔴 Red Zone</span>';
    } else if (satisfactionLevel === 'yellow') {
      satisfactionHTML = '<span style="background:#fffbeb; color:#d97706; border:1px solid #fcd34d; padding:2px 6px; border-radius:4px; font-weight:bold; font-size:10px; display:inline-block;">🟡 Yellow Zone</span>';
    } else if (satisfactionLevel === 'green') {
      satisfactionHTML = '<span style="background:#f0fdf4; color:#16a34a; border:1px solid #86efac; padding:2px 6px; border-radius:4px; font-weight:bold; font-size:10px; display:inline-block;">🟢 Green Zone</span>';
    }

    // Daily Comment (from management / RW-9752 / RW-1702)
    const commRecord = (staff.commentHistory || []).find(c => c.date === dateYYYYMMDD);
    let dailyComment = commRecord ? commRecord.comment : '';
    if (!dailyComment && dateYYYYMMDD === todayStr) {
      dailyComment = staff.todayComment || '';
    }

    let commentHTML = '';
    if (dailyComment) {
      commentHTML = `<div style="margin-top: 4px; padding: 4px 6px; background: #f8fafc; border-left: 3px solid #6366f1; border-radius: 4px; font-size: 10px; color: #334155;">
        <strong style="color: #4f46e5;">💬 Comment:</strong> ${dailyComment}
      </div>`;
    }

    // Sessions text
    let sessionsText = '-';
    if (clockRecord && clockRecord.sessions && clockRecord.sessions.length > 0) {
      sessionsText = clockRecord.sessions.map((s, i) => 
        `S${i+1}: ${s.clockIn} - ${s.clockOut || 'Active'} (${s.duration || '-'})`
      ).join('<br>');
    }

    // Tasks text
    let tasksText = '-';
    if (workRecord && workRecord.tasks && workRecord.tasks.length > 0) {
      tasksText = workRecord.tasks.map(t => 
        `<div style="margin-bottom: 2px; font-size: 10px;">
          ${t.completed ? '<span style="color:#10b981; font-weight:bold;">[✓]</span>' : '<span style="color:#ef4444; font-weight:bold;">[✗]</span>'} 
          ${t.name} ${t.isExtra ? '<span style="color:#3b82f6; font-size:8px; font-weight:bold;">(EXTRA)</span>' : ''}
        </div>`
      ).join('');
    }

    const tasksAndCommentHTML = (tasksText !== '-' || commentHTML)
      ? `${tasksText !== '-' ? tasksText : ''}${commentHTML}`
      : '-';

    const totalHours = clockRecord ? clockRecord.totalHours : '-';

    dailyRowsHTML += `
      <tr style="border-bottom: 1px solid #e5e7eb; font-size: 11px;">
        <td style="padding: 8px; vertical-align: top;">${d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', weekday: 'short' })}</td>
        <td style="padding: 8px; vertical-align: top; ${statusClass}">${status}</td>
        <td style="padding: 8px; vertical-align: top;">${satisfactionHTML}</td>
        <td style="padding: 8px; vertical-align: top; font-weight: bold; text-align: center;">${totalHours}</td>
        <td style="padding: 8px; vertical-align: top; font-size: 10px; line-height: 1.4;">${sessionsText}</td>
        <td style="padding: 8px; vertical-align: top;">${tasksAndCommentHTML}</td>
      </tr>
    `;
  }

  const baseSalary = monthReport?.baseSalary ?? staff.monthlySalary ?? 0;
  const payout = monthReport?.finalPayout ?? 0;
  const deduction = monthReport?.deduction ?? 0;
  const presents = monthReport?.presents ?? 0;
  const leaves = monthReport?.leaves ?? 0;
  const halfDays = monthReport?.halfDays ?? 0;
  const efficiency = monthReport?.attendancePercentage ?? 0;
  const totalHoursWorked = monthReport?.totalHoursWorked ?? 0;
  const hourlyRate = monthReport?.hourlyRate ?? 0;
  const clUsed = monthReport?.casualLeaveUsed ? 'Yes' : 'No';

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <title>Monthly Performance Report - ${staff.name}</title>
    </head>
    <body style="margin: 0; padding: 25px; background: #fff; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; color: #1f2937;">
      
      <div style="width: 190mm; margin: 0 auto; background: #fff;">
        
        <!-- HEADER -->
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 25px;">
          <tr>
            <td style="vertical-align: top;">
              <div style="font-size: 22px; font-weight: 800; letter-spacing: -0.5px; color: #1e3a8a;">RIZE WORLD DIGITAL MARKETING</div>
              <div style="font-size: 11px; color: #6b7280; font-weight: bold; text-transform: uppercase; margin-top: 3px; letter-spacing: 1px;">Monthly Performance & Payout Report</div>
            </td>
            <td style="text-align: right; vertical-align: top;">
              <div style="font-size: 16px; font-weight: 800; color: #0d9488;">${selectedMonthStr}</div>
              <div style="font-size: 10px; color: #9ca3af; margin-top: 3px;">Generated on: ${new Date().toLocaleDateString('en-IN')}</div>
            </td>
          </tr>
        </table>

        <!-- PROFILE AND CALCULATIONS GRID -->
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 25px;">
          <tr>
            <!-- Employee Details Card -->
            <td style="width: 48%; vertical-align: top; padding: 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px;">
              <div style="font-size: 10px; font-weight: bold; color: #64748b; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 8px;">Employee Profile</div>
              <div style="font-size: 16px; font-weight: 800; color: #0f172a; margin-bottom: 6px;">${staff.name}</div>
              <table style="width: 100%; font-size: 11px; line-height: 1.6;">
                <tr><td style="color:#64748b; width: 35%;">ID:</td><td style="font-weight:bold;">${staff.employeeId || '-'}</td></tr>
                <tr><td style="color:#64748b;">Department:</td><td style="font-weight:bold;">${staff.department}</td></tr>
                <tr><td style="color:#64748b;">Role:</td><td style="font-weight:bold;">${staff.role || 'Employee'}</td></tr>
                <tr><td style="color:#64748b;">Job Type:</td><td style="font-weight:bold;">${staff.jobType}</td></tr>
                <tr><td style="color:#64748b;">Email:</td><td>${staff.email}</td></tr>
                <tr><td style="color:#64748b;">Phone:</td><td>${staff.phone}</td></tr>
              </table>
            </td>
            
            <td style="width: 4%;"></td>

            <!-- Payout Summary Card -->
            <td style="width: 48%; vertical-align: top; padding: 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px;">
              <div style="font-size: 10px; font-weight: bold; color: #64748b; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 8px;">Payout Summary</div>
              <div style="font-size: 20px; font-weight: 800; color: #10b981; margin-bottom: 6px;">₹${payout.toLocaleString('en-IN')}</div>
              <table style="width: 100%; font-size: 11px; line-height: 1.6;">
                <tr><td style="color:#64748b; width: 45%;">Base Salary:</td><td style="font-weight:bold;">₹${baseSalary.toLocaleString('en-IN')}</td></tr>
                <tr><td style="color:#64748b;">Hourly Rate:</td><td style="font-weight:bold;">₹${hourlyRate} / hr</td></tr>
                <tr><td style="color:#64748b;">Hours Worked:</td><td style="font-weight:bold;">${totalHoursWorked} hrs</td></tr>
                <tr><td style="color:#64748b;">Deductions:</td><td style="font-weight:bold; color:#ef4444;">- ₹${deduction.toLocaleString('en-IN')}</td></tr>
                <tr><td style="color:#64748b;">Efficiency:</td><td style="font-weight:bold; color:#2563eb;">${efficiency}%</td></tr>
              </table>
            </td>
          </tr>
        </table>

        <!-- ATTENDANCE BREAKDOWN CARDS -->
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 25px;">
          <tr>
            <td style="width: 23%; padding: 10px; text-align: center; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px;">
              <div style="font-size: 9px; font-weight: bold; color: #15803d; text-transform: uppercase; letter-spacing: 0.5px;">Presents</div>
              <div style="font-size: 18px; font-weight: 800; color: #166534; margin-top: 4px;">${presents} <span style="font-size: 10px; font-weight: 500; color: #15803d;">Days</span></div>
            </td>
            <td style="width: 2%;"></td>
            <td style="width: 23%; padding: 10px; text-align: center; background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px;">
              <div style="font-size: 9px; font-weight: bold; color: #b91c1c; text-transform: uppercase; letter-spacing: 0.5px;">Full Leaves</div>
              <div style="font-size: 18px; font-weight: 800; color: #991b1b; margin-top: 4px;">${leaves} <span style="font-size: 10px; font-weight: 500; color: #b91c1c;">Days</span></div>
            </td>
            <td style="width: 2%;"></td>
            <td style="width: 23%; padding: 10px; text-align: center; background: #fffbeb; border: 1px solid #fef3c7; border-radius: 8px;">
              <div style="font-size: 9px; font-weight: bold; color: #b45309; text-transform: uppercase; letter-spacing: 0.5px;">Half-Days</div>
              <div style="font-size: 18px; font-weight: 800; color: #92400e; margin-top: 4px;">${halfDays} <span style="font-size: 10px; font-weight: 500; color: #b45309;">Days</span></div>
            </td>
            <td style="width: 2%;"></td>
            <td style="width: 23%; padding: 10px; text-align: center; background: #f5f3ff; border: 1px solid #ddd6fe; border-radius: 8px;">
              <div style="font-size: 9px; font-weight: bold; color: #6d28d9; text-transform: uppercase; letter-spacing: 0.5px;">CL Applied</div>
              <div style="font-size: 18px; font-weight: 800; color: #5b21b6; margin-top: 4px;">${clUsed}</div>
            </td>
          </tr>
        </table>

        <!-- DAILY LOG TITLE -->
        <div style="font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; border-bottom: 2px solid #e2e8f0; padding-bottom: 6px; margin-bottom: 12px; color: #1e3a8a;">
          Daily Clock Cycle & Task Log
        </div>

        <!-- DAILY LOGS TABLE -->
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
          <thead>
            <tr style="background: #f1f5f9; border-bottom: 2px solid #cbd5e1; font-size: 10px; font-weight: bold; text-transform: uppercase; color: #475569; text-align: left;">
              <th style="padding: 8px; width: 12%;">Date</th>
              <th style="padding: 8px; width: 14%;">Status</th>
              <th style="padding: 8px; width: 14%;">Satisfaction Zone</th>
              <th style="padding: 8px; width: 8%; text-align: center;">Hours</th>
              <th style="padding: 8px; width: 18%;">Sessions Details</th>
              <th style="padding: 8px; width: 34%;">Working Tasks & Comments</th>
            </tr>
          </thead>
          <tbody>
            ${dailyRowsHTML}
          </tbody>
        </table>

      </div>

    </body>
    </html>
  `;
};

// ─── Password Gate (shared with Salary Sheet) ────────────────────────────────────────
const PerformancePasswordGate = ({ onUnlock }) => {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [shake, setShake] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!password.trim()) return;
    setLoading(true);
    setError('');
    try {
      const data = await verifySalarySheetPassword(password);
      if (data.success) {
        sessionStorage.setItem('salary_unlocked', 'true');
        onUnlock();
      } else {
        setError(data.message || 'Incorrect password.');
        setShake(true);
        setTimeout(() => setShake(false), 600);
      }
    } catch {
      setError('Server error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center p-6">
      <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="w-full max-w-md">
        <motion.div
          animate={shake ? { x: [-12, 12, -10, 10, -6, 6, 0] } : {}}
          transition={{ duration: 0.5 }}
          className="relative bg-white dark:bg-gray-900 rounded-3xl shadow-2xl shadow-black/10 dark:shadow-black/40 border border-gray-100 dark:border-white/10 overflow-hidden"
        >
          <div className="h-1.5 w-full bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500" />
          <div className="p-8 sm:p-10">
            <div className="flex justify-center mb-8">
              <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center shadow-lg shadow-indigo-500/30">
                <Lock className="w-9 h-9 text-white" />
              </div>
            </div>
            <div className="text-center mb-8">
              <h1 className="text-2xl font-extrabold text-gray-900 dark:text-white mb-2">Staff Performance</h1>
              <p className="text-sm text-gray-500 dark:text-gray-400">This page contains confidential salary and performance data. Enter the admin password to continue.</p>
            </div>
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="relative">
                <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">Access Password</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => { setPassword(e.target.value); setError(''); }}
                    placeholder="Enter admin password"
                    className="w-full px-4 py-3.5 pr-12 rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all"
                    autoFocus
                  />
                  <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors p-1">
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <AnimatePresence>
                  {error && (
                    <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="flex items-center gap-1.5 mt-2">
                      <ShieldAlert className="w-3.5 h-3.5 text-red-500 shrink-0" />
                      <p className="text-xs text-red-500">{error}</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
              <button
                type="submit"
                disabled={loading || !password.trim()}
                className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl bg-gradient-to-r from-indigo-500 to-purple-600 text-white font-semibold shadow-lg shadow-indigo-500/25 hover:shadow-indigo-500/40 hover:scale-[1.02] active:scale-100 transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
              >
                {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Unlock className="w-4 h-4" />}
                {loading ? 'Verifying…' : 'Unlock Performance Page'}
              </button>
            </form>
            <p className="text-center text-xs text-gray-400 dark:text-gray-600 mt-6">🔒 Session automatically locks when you close the tab</p>
          </div>
        </motion.div>
      </motion.div>
    </div>
  );
};

const StaffPerformance = ({ staffId, onBack }) => {
  const [staff, setStaff] = useState(null);
  const [selectedDate, setSelectedDate] = useState(getTodayDateString());
  const [allStaff, setAllStaff] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editForm, setEditForm] = useState({
    name: '',
    phone: '',
    email: '',
    monthlySalary: '',
    department: 'Development',
    jobType: 'Permanent',
    role: 'HR',
    salaryCalculationType: 'hourly',
    exemptClockInOut: false,
    joiningDate: '',
    salaryEffectiveDate: new Date().toISOString().split('T')[0],
    accountHolder: '',
    accountNumber: '',
    ifscCode: '',
    bankName: '',
    password: ''
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [documentName, setDocumentName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [fullImageModal, setFullImageModal] = useState({ isOpen: false, src: '', title: '' });

  const getProfilePicUrl = (pic) => {
    if (!pic) return null;
    if (pic.startsWith('http://') || pic.startsWith('https://')) return pic;
    const base = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
      ? `${BASE_URL.replace('/api', '')}`
      : 'https://backend.rizeworld.in';
    return `${base}${pic.startsWith('/') ? '' : '/'}${pic}`;
  };

  const handleProfilePicUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append('profilePic', file);
    try {
      const res = await fetch(`${BASE_URL}/staff/${staffId}/profile-pic`, {
        method: 'POST',
        body: formData
      });
      const result = await res.json();
      if (result.success) {
        setStaff(result.data);
        alert('Profile picture updated successfully!');
      } else {
        alert('Failed to upload profile picture: ' + (result.message || 'Error'));
      }
    } catch (err) {
      console.error('Error uploading profile picture:', err);
      alert('Error uploading profile picture');
    }
  };

  useEffect(() => {
    const fetchStaffDetails = async () => {
      try {
        setLoading(true);
        const [staffRes, allStaffRes] = await Promise.all([
          getStaffById(staffId),
          getAllStaff()
        ]);
        if (allStaffRes?.success) {
          setAllStaff(allStaffRes.data);
        }
        if (staffRes?.success && staffRes.data) {
          const foundStaff = staffRes.data;
          setStaff(foundStaff);
          const isDaily = isDailyRatedStaff(foundStaff);
          // Initialize edit form with staff data
          setEditForm({
            name: foundStaff?.name || '',
            phone: foundStaff?.phone || '',
            email: foundStaff?.email || '',
            monthlySalary: foundStaff?.monthlySalary || '',
            department: foundStaff?.department || 'Development',
            jobType: foundStaff?.jobType || 'Permanent',
            role: foundStaff?.role || 'HR',
            salaryCalculationType: foundStaff?.salaryCalculationType || (isDaily ? 'daily' : 'hourly'),
            exemptClockInOut: foundStaff?.exemptClockInOut ?? isDaily,
            joiningDate: foundStaff?.joiningDate ? new Date(foundStaff.joiningDate).toISOString().split('T')[0] : '',
            salaryEffectiveDate: new Date().toISOString().split('T')[0],
            accountHolder: foundStaff?.accountHolder || '',
            accountNumber: foundStaff?.accountNumber || '',
            ifscCode: foundStaff?.ifscCode || '',
            bankName: foundStaff?.bankName || '',
            password: ''
          });
        }
      } catch (error) {
        console.error('Error fetching staff details:', error);
      } finally {
        setLoading(false);
      }
    };
    if (staffId) {
      fetchStaffDetails();
    }
  }, [staffId]);

  // Reusable input change handler
  const handleInputChange = (field, value) => {
    setEditForm(prev => ({
      ...prev,
      [field]: field === 'monthlySalary' ? (value ? Number(value) : '') : value
    }));
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const response = await fetch(`${BASE_URL}/staff/${staffId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          ...editForm,
          password: editForm.password ? editForm.password : undefined
        })
      });
      const result = await response.json();
      if (result.success) {
        setStaff(result.data);
        const isDaily = isDailyRatedStaff(result.data);
        // Update edit form with new data
        setEditForm({
          name: result.data.name || '',
          phone: result.data.phone || '',
          email: result.data.email || '',
          monthlySalary: result.data.monthlySalary || '',
          department: result.data.department || 'Development',
          jobType: result.data.jobType || 'Permanent',
          role: result.data.role || 'HR',
          salaryCalculationType: result.data.salaryCalculationType || (isDaily ? 'daily' : 'hourly'),
          exemptClockInOut: result.data.exemptClockInOut ?? isDaily,
          joiningDate: result.data.joiningDate ? new Date(result.data.joiningDate).toISOString().split('T')[0] : '',
          salaryEffectiveDate: new Date().toISOString().split('T')[0],
          accountHolder: result.data.accountHolder || '',
          accountNumber: result.data.accountNumber || '',
          ifscCode: result.data.ifscCode || '',
          bankName: result.data.bankName || '',
          password: ''
        });
        setIsEditModalOpen(false);
        alert('Staff details updated successfully!');
      } else {
        alert('Failed to update staff details: ' + result.message);
      }
    } catch (error) {
      console.error('Error updating staff details:', error);
      alert('Error updating staff details!');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUploadDocument = async () => {
    if (!selectedFile) {
      alert('Please select a file');
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('document', selectedFile);
      formData.append('name', documentName || selectedFile.name);

      const response = await fetch(`${BASE_URL}/staff/${staffId}/upload-document`, {
        method: 'POST',
        body: formData
      });

      const result = await response.json();
      if (result.success) {
        setStaff(result.data);
        setSelectedFile(null);
        setDocumentName('');
        alert('Document uploaded successfully');
      } else {
        alert('Failed to upload document: ' + result.message);
      }
    } catch (error) {
      console.error('Error uploading document:', error);
      alert('Error uploading document');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteDocument = async (docId) => {
    if (!confirm('Are you sure you want to delete this document?')) {
      return;
    }

    try {
      const response = await fetch(`${BASE_URL}/staff/${staffId}/document/${docId}`, {
        method: 'DELETE'
      });

      const result = await response.json();
      if (result.success) {
        setStaff(result.data);
        alert('Document deleted successfully');
      } else {
        alert('Failed to delete document: ' + result.message);
      }
    } catch (error) {
      console.error('Error deleting document:', error);
      alert('Error deleting document');
    }
  };

  const [selectedReportMonth, setSelectedReportMonth] = useState('');

  const availableMonths = useMemo(() => {
    if (!staff) return [];
    
    const months = new Set();
    
    const now = new Date();
    const currentMonthName = getCurrentSalaryCycleMonth(now);
    months.add(currentMonthName);

    const addDateMonth = (dateInput) => {
      if (!dateInput) return;
      const d = new Date(dateInput);
      if (isNaN(d.getTime())) return;
      d.setHours(0, 0, 0, 0);
      const start = new Date(CALCULATION_START_DATE);
      start.setHours(0, 0, 0, 0);
      const diffDays = Math.round((d.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
      if (diffDays < 0) return;
      const monthOffset = Math.floor(diffDays / 30);
      const targetDate = new Date(2026, 6 + monthOffset, 1);
      months.add(targetDate.toLocaleString('default', { month: 'long', year: 'numeric' }));
    };

    (staff.clock || []).forEach(r => addDateMonth(r.date));
    (staff.salaryHistory || []).forEach(h => {
      if (h.month) {
        months.add(h.month.replace(/\s*\(Current\)/i, '').trim());
      }
    });
    (staff.attendance || []).forEach(a => addDateMonth(a.date));
    (staff.leaves || []).forEach(l => addDateMonth(l.date));
    (staff.work || []).forEach(w => addDateMonth(w.date));

    const sortedMonths = Array.from(months).filter(mStr => {
      const match = mStr.match(/([A-Za-z]+)\s+(\d+)/);
      if (!match) return false;
      const mName = match[1];
      const yr = parseInt(match[2]);
      const mIdx = new Date(Date.parse(mName + " 1, 2012")).getMonth();
      return yr > 2026 || (yr === 2026 && mIdx >= 6);
    }).sort((a, b) => {
      const dateA = new Date(Date.parse(a + " 1"));
      const dateB = new Date(Date.parse(b + " 1"));
      return dateB.getTime() - dateA.getTime();
    });

    return sortedMonths;
  }, [staff]);

  const performanceReport = useMemo(() => {
    if (!staff || availableMonths.length === 0) return [];

    const monthList = [];

    availableMonths.forEach(mStr => {
      const match = mStr.match(/([A-Za-z]+)\s+(\d+)/);
      if (match) {
        const monthName = match[1];
        const year = parseInt(match[2]);
        const monthIndex = new Date(Date.parse(monthName + " 1, 2012")).getMonth();

        const paidHistory = (staff.salaryHistory || []).find(h => {
          const hCleaned = h.month.replace(/\s*\(Current\)/i, '').trim();
          return hCleaned === mStr;
        });

        const metrics = calculatePayoutForMonth(staff, year, monthIndex, paidHistory);
        if (metrics) {
          const currentCycleMonth = getCurrentSalaryCycleMonth();
          const isCurrent = mStr === currentCycleMonth;
          monthList.push({
            month: isCurrent ? `${mStr} (Current)` : mStr,
            rawMonth: mStr,
            ...metrics
          });
        }
      }
    });

    return monthList;
  }, [staff, availableMonths]);

  useEffect(() => {
    if (availableMonths && availableMonths.length > 0 && !selectedReportMonth) {
      setSelectedReportMonth(availableMonths[0]);
    }
  }, [availableMonths, selectedReportMonth]);

  useEffect(() => {
    if (selectedReportMonth) {
      const match = selectedReportMonth.match(/([A-Za-z]+)\s+(\d+)/);
      if (match) {
        const monthName = match[1];
        const year = parseInt(match[2]);
        const monthIndex = new Date(Date.parse(monthName + " 1, 2012")).getMonth();
        
        const seqDates = get30DaySequenceDates(year, monthIndex);
        if (seqDates.length > 0) {
          const firstDate = seqDates[0];
          const y = firstDate.getFullYear();
          const m = String(firstDate.getMonth() + 1).padStart(2, '0');
          const d = String(firstDate.getDate()).padStart(2, '0');
          setSelectedDate(`${y}-${m}-${d}`);
        }
      }
    }
  }, [selectedReportMonth]);

  const handleDownloadMonthlyReport = async () => {
    if (!staff || !selectedReportMonth) return;
    try {
      const filename = `Monthly_Report_${staff.name.replace(/\s+/g, '_')}_${selectedReportMonth.replace(/\s+/g, '_')}.pdf`;
      const html = generateMonthlyReportHTML(staff, selectedReportMonth);
      
      alert('Generating monthly report PDF, please wait...');
      await htmlToPDF(html, filename);
    } catch (err) {
      console.error('Error generating PDF:', err);
      alert('Failed to generate PDF monthly report: ' + err.message);
    }
  };

  const renderDailyClockCycle = () => {
    if (!staff) return null;

    const selectedLocalDateStr = getLocalDateStringFromInput(selectedDate);
    
    // Find daily records
    const dailyClockRecord = (staff.clock || []).find(
      r => getLocalDateString(r.date) === selectedLocalDateStr
    );
    const dailyAttendanceRecord = (staff.attendance || []).find(
      a => getLocalDateString(a.date) === selectedLocalDateStr
    );
    const dailyLeaveRecord = (staff.leaves || []).find(
      l => getLocalDateString(l.date) === selectedLocalDateStr
    );

    const [year, month, day] = selectedDate.split('-').map(Number);
    const dateObj = new Date(year, month - 1, day);
    const isSunday = dateObj.getDay() === 0;

    const niceDate = formatSelectedDateNice(selectedDate);

    // Determine status badge
    let statusText = "No Record";
    let statusColor = "bg-gray-100 text-gray-500 dark:bg-white/5 dark:text-gray-400";
    
    if (dailyClockRecord) {
      const hasActiveSession = dailyClockRecord.sessions.some(s => !s.clockOut);
      if (hasActiveSession) {
        statusText = "Active Now";
        statusColor = "bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 animate-pulse";
      } else {
        statusText = dailyAttendanceRecord?.status || "Present";
        if (statusText === "Half-Day") {
          statusColor = "bg-amber-500/20 text-amber-600 dark:text-amber-400";
        } else {
          statusColor = "bg-emerald-500/20 text-emerald-600 dark:text-emerald-400";
        }
      }
    } else if (isSunday) {
      statusText = "Sunday (Paid)";
      statusColor = "bg-blue-500/20 text-blue-600 dark:text-blue-400";
    } else if (dailyLeaveRecord) {
      statusText = `Leave (${dailyLeaveRecord.type || 'Casual'})`;
      statusColor = "bg-purple-500/20 text-purple-600 dark:text-purple-400";
    } else if (dailyAttendanceRecord) {
      statusText = dailyAttendanceRecord.status;
      if (statusText === "Absent") {
        statusColor = "bg-rose-500/20 text-rose-600 dark:text-rose-400";
      } else if (statusText === "On Leave") {
        statusText = "On Leave";
        statusColor = "bg-purple-500/20 text-purple-600 dark:text-purple-400";
      } else if (statusText === "Half-Day") {
        statusColor = "bg-amber-500/20 text-amber-600 dark:text-amber-400";
      }
    } else {
      // Check if date is in the future
      const today = new Date();
      today.setHours(0,0,0,0);
      if (dateObj > today) {
        statusText = "Scheduled";
        statusColor = "bg-gray-100 text-gray-500 dark:bg-white/5 dark:text-gray-400";
      } else {
        statusText = "Absent (Unmarked)";
        statusColor = "bg-rose-500/10 text-rose-500/70";
      }
    }

    return (
      <div className="space-y-4">
        {/* Day Header Info */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center p-4 bg-gray-50 dark:bg-white/5 rounded-2xl border border-gray-100 dark:border-white/5 gap-3">
          <div>
            <h4 className="text-sm font-black text-gray-400 uppercase tracking-wider">Selected Date</h4>
            <p className="text-base sm:text-lg font-black text-gray-900 dark:text-white mt-0.5">{niceDate}</p>
          </div>
          <div className="flex items-center gap-3">
            <span className={`px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider ${statusColor}`}>
              {statusText}
            </span>
            {dailyClockRecord && (
              <span className="px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider bg-blue-500/20 text-blue-600 dark:text-blue-400">
                Total: {dailyClockRecord.totalHours || '-'}
              </span>
            )}
          </div>
        </div>

        {/* Sessions list */}
        {dailyClockRecord && dailyClockRecord.sessions && dailyClockRecord.sessions.length > 0 ? (
          <div className="relative border-l-2 border-blue-500/20 ml-4 pl-6 space-y-6 py-2">
            {dailyClockRecord.sessions.map((session, idx) => (
              <div key={session._id || idx} className="relative group">
                {/* Timeline Dot Icon */}
                <div className="absolute -left-[35px] top-0.5 w-6.5 h-6.5 rounded-full bg-blue-500/10 dark:bg-blue-500/20 border-2 border-white dark:border-[#111] flex items-center justify-center text-blue-500 group-hover:scale-110 transition-transform">
                  <Clock size={12} className="text-blue-500" />
                </div>
                
                {/* Session Card */}
                <div className="bg-gray-50 dark:bg-white/5 p-4 rounded-2xl border border-gray-100 dark:border-white/5 space-y-3">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-black text-blue-500 uppercase tracking-widest">Session {idx + 1}</span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider ${session.clockOut ? 'bg-gray-200 text-gray-600 dark:bg-white/10 dark:text-gray-300' : 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'}`}>
                      {session.clockOut ? 'Completed' : 'In Progress'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {/* Clock In */}
                    <div className="flex items-center gap-3">
                      <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-500">
                        <LogIn size={16} />
                      </div>
                      <div>
                        <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Clock In</p>
                        <p className="text-sm font-black text-gray-900 dark:text-white">{session.clockIn}</p>
                      </div>
                    </div>

                    {/* Clock Out */}
                    <div className="flex items-center gap-3">
                      <div className={`p-2 rounded-xl ${session.clockOut ? 'bg-rose-500/10 text-rose-500' : 'bg-gray-100 dark:bg-white/5 text-gray-400'}`}>
                        <LogOut size={16} />
                      </div>
                      <div>
                        <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Clock Out</p>
                        <p className="text-sm font-black text-gray-900 dark:text-white">{session.clockOut || '-'}</p>
                      </div>
                    </div>

                    {/* Duration */}
                    <div className="flex items-center gap-3">
                      <div className="p-2 rounded-xl bg-blue-500/10 text-blue-500">
                        <Clock size={16} />
                      </div>
                      <div>
                        <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Duration</p>
                        <p className="text-sm font-black text-gray-900 dark:text-white">{session.duration || '-'}</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          /* Empty / Holiday / Absent State */
          <div className="flex flex-col items-center justify-center p-8 bg-gray-50 dark:bg-white/5 rounded-2xl border border-gray-100 dark:border-white/5 text-center space-y-3">
            <div className="p-4 rounded-full bg-gray-100 dark:bg-white/5 text-gray-400 dark:text-gray-500">
              <Calendar size={36} />
            </div>
            <div>
              <p className="text-base font-black text-gray-900 dark:text-white">No Clock Cycle Record</p>
              <p className="text-xs font-bold text-gray-400 dark:text-gray-500 mt-1 max-w-sm">
                {isSunday 
                  ? "This date falls on a Sunday, which is a paid holiday. No attendance or clock-in records are expected." 
                  : dailyLeaveRecord 
                    ? `The employee is marked on leave (${dailyLeaveRecord.type || 'Casual'}) for this date.` 
                    : dailyAttendanceRecord?.status === "On Leave"
                      ? "The employee is marked on leave for this date."
                      : dailyAttendanceRecord?.status === "Absent"
                        ? "The employee has been marked as absent for this date."
                        : "No clock-in or clock-out sessions exist for this day."
                }
              </p>
            </div>
          </div>
        )}
      </div>
    );
  };

  // Update edit form when modal opens or staff changes
  useEffect(() => {
    if (isEditModalOpen && staff) {
      const isDaily = isDailyRatedStaff(staff);
      setEditForm({
        name: staff.name || '',
        phone: staff.phone || '',
        email: staff.email || '',
        monthlySalary: staff.monthlySalary || '',
        department: staff.department || 'Development',
        jobType: staff.jobType || 'Permanent',
        role: staff.role || 'HR',
        salaryCalculationType: staff.salaryCalculationType || (isDaily ? 'daily' : 'hourly'),
        exemptClockInOut: staff.exemptClockInOut ?? isDaily,
        joiningDate: staff.joiningDate ? new Date(staff.joiningDate).toISOString().split('T')[0] : '',
        salaryEffectiveDate: new Date().toISOString().split('T')[0],
        accountHolder: staff.accountHolder || '',
        accountNumber: staff.accountNumber || '',
        ifscCode: staff.ifscCode || '',
        bankName: staff.bankName || '',
        password: ''
      });
    }
  }, [isEditModalOpen, staff]);

  if (loading) return (
    <div className="flex items-center justify-center h-screen">
      <div className="w-12 h-12 border-4 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
    </div>
  );

  if (!staff) return <div className="p-8 text-center">Staff member not found.</div>;

  return (
    <motion.div 
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6 sm:space-y-8"
    >
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-gray-100 dark:border-white/5 pb-6">
        <button 
          onClick={onBack}
          className="flex items-center gap-2 text-gray-500 hover:text-gray-900 dark:hover:text-white transition-colors self-start"
        >
          <ArrowLeft size={20} />
          <span className="font-bold uppercase tracking-widest text-xs">Back to Staff List</span>
        </button>
        <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-4">
          <div className="text-left">
            <h1 className="text-2xl sm:text-3xl font-black text-gray-900 dark:text-white uppercase tracking-tight">Performance Report</h1>
            <p className="text-[10px] sm:text-xs font-bold text-gray-500 uppercase tracking-widest">Monthly Salary & Attendance Breakdown</p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <select
              value={selectedReportMonth}
              onChange={(e) => setSelectedReportMonth(e.target.value)}
              className="bg-black/5 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl px-4 py-2.5 text-sm font-bold text-gray-700 dark:text-gray-200 focus:outline-none focus:border-blue-500 cursor-pointer"
            >
              {availableMonths.map(m => (
                <option key={m} value={m} className="text-gray-900 dark:bg-gray-900 dark:text-white">
                  {m}
                </option>
              ))}
            </select>
            <button
              onClick={handleDownloadMonthlyReport}
              className="flex items-center gap-2 bg-gradient-to-r from-emerald-500 to-teal-500 text-white px-4 py-2.5 rounded-lg text-sm font-bold shadow-md hover:shadow-lg transition-all"
            >
              <Download size={16} />
              Download Report
            </button>
            <button
              onClick={() => setIsEditModalOpen(true)}
              className="flex items-center gap-2 bg-gradient-to-r from-blue-500 to-purple-500 text-white px-4 py-2.5 rounded-lg text-sm font-bold shadow-md hover:shadow-lg transition-all"
            >
              <Edit3 size={16} />
              Edit Details
            </button>
          </div>
        </div>
      </div>

      {/* Profile Card */}
      <div className="bg-white dark:bg-[#111] p-6 sm:p-8 rounded-3xl sm:rounded-[2.5rem] border border-gray-100 dark:border-white/5 shadow-sm flex flex-col md:flex-row gap-6 sm:gap-8 items-center">
        <div className="shrink-0">
          <div
            onClick={() => {
              if (staff.profilePic) {
                setFullImageModal({
                  isOpen: true,
                  src: getProfilePicUrl(staff.profilePic),
                  title: `${staff.name} (${staff.employeeId || 'Staff'})`
                });
              }
            }}
            className={`w-32 h-32 rounded-full overflow-hidden shadow-xl ring-4 ring-blue-500/30 dark:ring-blue-400/20 shrink-0 bg-slate-900 flex items-center justify-center transition-transform hover:scale-105 ${
              staff.profilePic ? 'cursor-pointer' : ''
            }`}
            title={staff.profilePic ? "Click to view full image" : ""}
          >
            {staff.profilePic ? (
              <img
                src={getProfilePicUrl(staff.profilePic)}
                alt={staff.name}
                className="w-full h-full object-cover rounded-full block border-0 outline-none"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            ) : (
              <div className="flex flex-col items-center justify-center">
                <span className="text-4xl font-black text-blue-400">
                  {staff.name?.charAt(0)?.toUpperCase() || 'E'}
                </span>
              </div>
            )}
          </div>
        </div>
        <div className="flex-1 space-y-4 text-center md:text-left">
          <div>
            <h2 className="text-3xl sm:text-4xl font-black text-gray-900 dark:text-white">{staff.name}</h2>
            <p className="text-blue-500 font-black uppercase tracking-[0.2em] text-sm mt-1">{staff.role ? `${staff.role} • ` : ''}{staff.department} • {staff.jobType}</p>
          </div>
          <div className="flex flex-wrap gap-6 justify-center md:justify-start">
            <span className="flex items-center gap-2 text-gray-500 font-bold text-sm"><Mail size={16} /> {staff.email}</span>
            <span className="flex items-center gap-2 text-gray-500 font-bold text-sm"><Phone size={16} /> {staff.phone}</span>
            <span className="flex items-center gap-2 text-gray-500 font-bold text-sm"><Briefcase size={16} /> Base: ₹{staff.monthlySalary?.toLocaleString()}</span>
            {staff.reportingPerson && (() => {
              const reportingPersonIds = Array.isArray(staff.reportingPerson)
                ? staff.reportingPerson
                : (staff.reportingPerson && staff.reportingPerson !== '-' ? [staff.reportingPerson] : []);

              if (reportingPersonIds.length === 0) return null;

              const managerNames = reportingPersonIds
                .map(id => {
                  const match = allStaff.find(s => s.employeeId === id);
                  return match ? match.name : id;
                })
                .join(', ');

              return (
                <span className="flex items-center gap-2 text-gray-500 font-bold text-sm" title={`IDs: ${reportingPersonIds.join(', ')}`}>
                  <User size={16} /> Repo: {managerNames || '-'}
                </span>
              );
            })()}
            <span className="flex items-center gap-2 text-gray-500 font-bold text-sm">
              <Clock size={16} />
              {(() => {
                const currentMonthTotalMinutes = calculateCurrentMonthTotalHours(staff.clock || []);
                const expectedMinutes = getCurrentMonthExpectedHours();
                const differenceMinutes = currentMonthTotalMinutes - expectedMinutes;
                const currentMonthTotalFormatted = formatHoursMinutes(currentMonthTotalMinutes);
                const differenceFormatted = formatHoursMinutes(Math.abs(differenceMinutes));
                
                return (
                  <>
                    {currentMonthTotalFormatted} This Month
                    {differenceMinutes !== 0 && (
                      <span className={`ml-2 ${differenceMinutes > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                        ({differenceMinutes > 0 ? '+' : '-'}{differenceFormatted})
                      </span>
                    )}
                  </>
                );
              })()}
            </span>
          </div>
        </div>
      </div>

      {/* Daily Clock Cycle (Individual Clock Cycle of Selected Date) */}
      <div className="bg-white dark:bg-[#111] p-6 sm:p-8 rounded-3xl sm:rounded-[2.5rem] border border-gray-100 dark:border-white/5 shadow-sm space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-xl sm:text-2xl font-black text-gray-900 dark:text-white flex items-center gap-2">
              <Clock className="text-blue-500" size={24} />
              Daily Clock Cycle
            </h3>
            <p className="text-[10px] sm:text-xs font-bold text-gray-500 uppercase tracking-widest mt-1">Select a date to view detailed log</p>
          </div>
          <div className="flex items-center gap-3">
            <Calendar size={18} className="text-gray-400" />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl px-4 py-2.5 text-sm text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
            />
          </div>
        </div>

        {/* Selected Date Details */}
        {renderDailyClockCycle()}
      </div>

      {/* Working Hours Calculation Breakdown */}
      <div className="bg-white dark:bg-[#111] p-6 sm:p-8 rounded-3xl sm:rounded-[2.5rem] border border-gray-100 dark:border-white/5 shadow-sm">
        <h3 className="text-xl sm:text-2xl font-black text-gray-900 dark:text-white mb-6 flex items-center gap-2">
          <Clock size={24} className="text-blue-500" />
          Working Hours Calculation
        </h3>
        {(() => {
          const perf = calculateMonthPerformance(staff, selectedReportMonth);
          if (!perf) return null;

          const currentMonthTotalFormatted = formatHoursMinutes(perf.actualMinutes);
          const expectedFormatted = formatHoursMinutes(perf.expectedMinutes);
          const differenceFormatted = formatHoursMinutes(Math.abs(perf.differenceMinutes));
          
          const startDateStr = perf.sequenceDates && perf.sequenceDates.length > 0
            ? perf.sequenceDates[0].toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
            : '-';
          const endDateStr = perf.sequenceDates && perf.sequenceDates.length > 0
            ? perf.sequenceDates[perf.sequenceDates.length - 1].toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
            : '-';

          return (
            <div className="space-y-4">
              {perf.sequenceDates && perf.sequenceDates.length > 0 && (
                <div className="p-3 bg-blue-500/10 border border-blue-500/20 rounded-xl flex items-center gap-2">
                  <Calendar size={16} className="text-blue-500 shrink-0" />
                  <span className="text-xs font-black text-blue-600 dark:text-blue-400">
                    Cycle Start Date: {startDateStr} &nbsp;({startDateStr} – {endDateStr})
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-4 bg-blue-500/5 border border-blue-500/10 rounded-2xl">
                  <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">Expected Hours</p>
                  <p className="text-xl font-black text-blue-600 dark:text-blue-400">{expectedFormatted}</p>
                  <p className="text-[10px] text-gray-500 mt-1">8.5h/day × {perf.daysToCount} days {perf.isCurrentMonth ? 'so far' : 'in month'}</p>
                </div>
                <div className="p-4 bg-gray-50 dark:bg-white/5 border border-gray-100 dark:border-white/5 rounded-2xl">
                  <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">Actual Hours Worked</p>
                  <p className="text-xl font-black text-gray-900 dark:text-white">{currentMonthTotalFormatted}</p>
                </div>
                <div className={`p-4 border rounded-2xl ${perf.differenceMinutes > 0 ? 'bg-emerald-500/5 border-emerald-500/10' : perf.differenceMinutes < 0 ? 'bg-rose-500/5 border-rose-500/10' : 'bg-gray-50 dark:bg-white/5 border-gray-100 dark:border-white/5'}`}>
                  <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">Difference</p>
                  <p className={`text-xl font-black ${perf.differenceMinutes > 0 ? 'text-emerald-600 dark:text-emerald-400' : perf.differenceMinutes < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-gray-900 dark:text-white'}`}>
                    {perf.differenceMinutes > 0 ? '+' : ''}{differenceFormatted}
                  </p>
                  <p className={`text-[10px] mt-1 ${perf.differenceMinutes > 0 ? 'text-emerald-500' : perf.differenceMinutes < 0 ? 'text-rose-500' : 'text-gray-500'}`}>
                    {perf.differenceMinutes > 0 ? 'Extra Hours' : perf.differenceMinutes < 0 ? 'Less Hours' : 'On Track'}
                  </p>
                </div>
              </div>
              
              <div className="p-4 bg-gray-50 dark:bg-white/5 border border-gray-100 dark:border-white/5 rounded-2xl">
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">Calculation Formula:</p>
                <div className="text-xs text-gray-600 dark:text-gray-400 space-y-1">
                  <p><strong>Cycle Dates:</strong> Start Date: {startDateStr} to {endDateStr}</p>
                  <p><strong>Expected Hours:</strong> 8.5 hours/day × Days = 8.5h/day × {perf.daysToCount} days = {expectedFormatted}</p>
                  <p><strong>Actual Hours:</strong> Sum of daily hours from clock records = {currentMonthTotalFormatted}</p>
                  <p><strong>Difference:</strong> Actual Hours - Expected Hours = {perf.differenceMinutes > 0 ? '+' : ''}{differenceFormatted}</p>
                </div>
              </div>
            </div>
          );
        })()}
      </div>

      {/* Advance Payments & Status Section */}
      {(() => {
        const advSummary = getStaffAdvanceSummary(staff);
        if (advSummary.totalGiven === 0) return null;
        return (
          <div className="bg-white dark:bg-[#111] p-6 sm:p-8 rounded-3xl sm:rounded-[2.5rem] border border-gray-100 dark:border-white/5 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 dark:border-white/5 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center">
                  <HandCoins size={20} />
                </div>
                <div>
                  <h3 className="text-xl font-black text-gray-900 dark:text-white">Advance Payments & Settlement</h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">Overview of advance pay received and salary deductions</p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20">
                <p className="text-[10px] font-bold text-amber-700 dark:text-amber-400 uppercase tracking-wider">Active Pending Advance</p>
                <p className="text-2xl font-black text-amber-600 dark:text-amber-400 mt-1">₹{advSummary.pendingBalance.toLocaleString('en-IN')}</p>
                <p className="text-[10px] text-gray-500 mt-0.5">{advSummary.pendingCount} unsettled record(s)</p>
              </div>
              <div className="p-4 rounded-2xl bg-blue-500/10 border border-blue-500/20">
                <p className="text-[10px] font-bold text-blue-700 dark:text-blue-400 uppercase tracking-wider">Total Advances Given</p>
                <p className="text-2xl font-black text-blue-600 dark:text-blue-400 mt-1">₹{advSummary.totalGiven.toLocaleString('en-IN')}</p>
                <p className="text-[10px] text-gray-500 mt-0.5">Lifetime advance amount</p>
              </div>
              <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20">
                <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider">Total Settled via Salary</p>
                <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1">₹{advSummary.totalSettled.toLocaleString('en-IN')}</p>
                <p className="text-[10px] text-gray-500 mt-0.5">Deducted from previous payouts</p>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Monthly Breakdown Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {performanceReport.map((report, idx) => {
          const startDateStr = report.sequenceDates && report.sequenceDates.length > 0
            ? report.sequenceDates[0].toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
            : '-';
          const endDateStr = report.sequenceDates && report.sequenceDates.length > 0
            ? report.sequenceDates[report.sequenceDates.length - 1].toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
            : '-';

          return (
            <motion.div 
              key={report.month}
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: idx * 0.1 }}
              className="bg-white dark:bg-[#111] p-6 sm:p-8 rounded-3xl sm:rounded-[2.5rem] border border-gray-100 dark:border-white/5 shadow-sm space-y-6 relative overflow-hidden group"
            >
              {/* Background Glow */}
              <div className="absolute -right-10 -top-10 w-40 h-40 bg-blue-500/5 blur-3xl rounded-full group-hover:bg-blue-500/10 transition-colors" />

              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 relative z-10">
                <div>
                  <h3 className="text-2xl font-black text-gray-900 dark:text-white uppercase tracking-tight">{report.month}</h3>
                  {report.sequenceDates && report.sequenceDates.length > 0 && (
                    <div className="flex items-center gap-1.5 mt-1.5">
                      <Calendar size={14} className="text-blue-500 shrink-0" />
                      <span className="text-xs font-bold text-blue-600 dark:text-blue-400 bg-blue-500/10 px-3 py-1 rounded-full border border-blue-500/20">
                        Start Date: {startDateStr} ({startDateStr} – {endDateStr})
                      </span>
                    </div>
                  )}
                  <div className="flex items-center gap-2 mt-2">
                    <div className="h-1 w-20 bg-gray-100 dark:bg-white/5 rounded-full overflow-hidden">
                      <div 
                        className="h-full bg-blue-500 rounded-full" 
                        style={{ width: `${report.attendancePercentage}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-black text-blue-500 uppercase">{report.attendancePercentage}% Efficiency</span>
                  </div>
                </div>
                <div className="text-left sm:text-right shrink-0">
                  <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">Final Net Payout</p>
                  <p className="text-3xl font-black text-emerald-500">₹{report.finalPayout.toLocaleString('en-IN')}</p>
                </div>
              </div>

            <div className="grid grid-cols-3 gap-4 relative z-10">
              <div className="p-3 sm:p-4 bg-gray-50 dark:bg-white/5 rounded-2xl border border-gray-100 dark:border-white/5">
                <p className="text-[9px] font-black text-gray-400 uppercase mb-1">Presents</p>
                <p className="text-base sm:text-xl font-black text-gray-900 dark:text-white">{report.presents} <span className="text-[10px] text-gray-500">Days</span></p>
              </div>
              <div className="p-3 sm:p-4 bg-gray-50 dark:bg-white/5 rounded-2xl border border-gray-100 dark:border-white/5">
                <p className="text-[9px] font-black text-gray-400 uppercase mb-1">Full Leaves</p>
                <p className="text-base sm:text-xl font-black text-rose-500">{report.leaves} <span className="text-[10px] text-gray-500">Days</span></p>
              </div>
              <div className="p-3 sm:p-4 bg-gray-50 dark:bg-white/5 rounded-2xl border border-gray-100 dark:border-white/5">
                <p className="text-[9px] font-black text-gray-400 uppercase mb-1">Half Days</p>
                <p className="text-base sm:text-xl font-black text-amber-500">{report.halfDays} <span className="text-[10px] text-gray-500">Days</span></p>
              </div>
            </div>

            <div className="p-4 bg-blue-500/5 border border-blue-500/10 rounded-2xl flex items-center justify-between relative z-10">
              <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400">
                <AlertCircle size={16} />
                <span className="text-[10px] font-black uppercase tracking-widest">Casual Leave Applied:</span>
              </div>
              <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded ${report.casualLeaveUsed ? 'bg-emerald-500/20 text-emerald-600' : 'bg-gray-200 text-gray-500'}`}>
                {report.casualLeaveUsed ? 'Yes (1 Free)' : 'Not Used'}
              </span>
            </div>

            <div className="p-4 bg-gray-50 dark:bg-white/5 border border-gray-100 dark:border-white/5 rounded-2xl relative z-10 text-[10px] text-gray-500 dark:text-gray-400 font-medium space-y-1.5">
              <p className="text-[9px] font-black text-gray-400 dark:text-gray-500 uppercase tracking-widest mb-1.5 border-b border-gray-100 dark:border-white/5 pb-1 flex items-center justify-between">
                <span>Salary Calculation Breakout:</span>
                <span className="font-mono">Base: ₹{(report.baseSalary || staff.monthlySalary || 0).toLocaleString('en-IN')}</span>
              </p>
              <p>Standard Hours/Day: 8.5 hrs × 30 days = 255 hrs/month</p>
              <p>Hourly Rate: ₹{report.hourlyRate ?? Math.round((staff.monthlySalary || 0) / 255)} /hr</p>
              <p>Total Hours Credited: {report.totalHoursWorked ?? '-'} hrs</p>
              <div className="pt-1.5 border-t border-gray-200 dark:border-white/10 space-y-1">
                <div className="flex justify-between items-center text-gray-700 dark:text-gray-200 font-bold">
                  <span>Gross Earned Salary:</span>
                  <span>₹{(report.earnedSalary ?? report.finalPayout).toLocaleString('en-IN')}</span>
                </div>
                {report.advanceDeduction > 0 && (
                  <div className="flex justify-between items-center text-rose-600 dark:text-rose-400 font-bold">
                    <span>Advance Pay Cut (Deduction):</span>
                    <span>- ₹{report.advanceDeduction.toLocaleString('en-IN')}</span>
                  </div>
                )}
                <div className="flex justify-between items-center text-emerald-600 dark:text-emerald-400 font-black text-xs pt-1 border-t border-dashed border-gray-200 dark:border-white/10">
                  <span>Net Payable / Paid:</span>
                  <span>₹{report.finalPayout.toLocaleString('en-IN')}</span>
                </div>
              </div>
            </div>

            <div className="flex justify-between items-center pt-4 border-t border-gray-100 dark:border-white/10 relative z-10">
              <div className="flex items-center gap-2 text-rose-500">
                <TrendingUp size={16} className="rotate-180" />
                <span className="text-xs font-bold uppercase tracking-widest">Attendance Deductions:</span>
              </div>
              <span className="text-lg font-black text-rose-500">- ₹{report.deduction.toLocaleString('en-IN')}</span>
            </div>
          </motion.div>
          );
        })}
      </div>
      
      {/* Edit Staff Details Modal */}
      <AnimatePresence>
        {isEditModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setIsEditModalOpen(false)}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          />
          
          {/* Modal */}
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            transition={{ duration: 0.3 }}
            className="relative w-full max-w-4xl mx-4 bg-white dark:bg-[#111] rounded-3xl sm:rounded-[2.5rem] border border-gray-100 dark:border-white/5 shadow-2xl overflow-y-auto max-h-[90vh]"
          >
            <form onSubmit={handleEditSubmit} className="p-6 sm:p-8 space-y-6">
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-3xl font-black text-gray-900 dark:text-white">Edit Staff Details</h2>
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="p-2 rounded-full hover:bg-gray-100 dark:hover:bg-white/10"
                >
                  <X size={24} />
                </button>
              </div>

              {/* Personal Information */}
              <div className="space-y-4">
                <h3 className="text-xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
                  <User size={20} />
                  Personal Information
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-gray-500 dark:text-gray-400">Full Name</label>
                    <input
                      type="text"
                      value={editForm.name}
                      onChange={(e) => handleInputChange('name', e.target.value)}
                      className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-gray-500 dark:text-gray-400">Phone Number</label>
                    <input
                      type="tel"
                      value={editForm.phone}
                      onChange={(e) => handleInputChange('phone', e.target.value)}
                      className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-gray-500 dark:text-gray-400">Email Address</label>
                    <input
                      type="email"
                      value={editForm.email}
                      onChange={(e) => handleInputChange('email', e.target.value)}
                      className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-gray-500 dark:text-gray-400">Password (leave blank to keep current)</label>
                    <input
                      type="password"
                      value={editForm.password}
                      onChange={(e) => handleInputChange('password', e.target.value)}
                      className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                      placeholder="Enter new password"
                    />
                  </div>
                </div>
              </div>

              {/* Job Information */}
              <div className="space-y-4 pt-4 border-t border-gray-200 dark:border-white/10">
                <h3 className="text-xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
                  <Briefcase size={20} />
                  Job Information
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-sm font-bold text-gray-500 dark:text-gray-400">Monthly Salary (₹)</label>
                      {Number(editForm.monthlySalary) > 0 && editForm.salaryCalculationType === 'daily' && (
                        <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-md">
                          1-Day Rate: ₹{Math.round(Number(editForm.monthlySalary) / 30)}/day
                        </span>
                      )}
                    </div>
                    <input
                      type="number"
                      value={editForm.monthlySalary}
                      onChange={(e) => handleInputChange('monthlySalary', e.target.value)}
                      className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-gray-500 dark:text-gray-400">Department</label>
                    <select
                      value={editForm.department}
                      onChange={(e) => handleInputChange('department', e.target.value)}
                      className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
                    >
                      <option value="Development">Development</option>
                      <option value="Designing & Editing">Designing & Editing</option>
                      <option value="Marketing">Marketing</option>
                      <option value="Accounts">Accounts</option>
                      <option value="HR">HR</option>
                      <option value="Sales Team">Sales Team</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-gray-500 dark:text-gray-400">Job Type</label>
                    <select
                      value={editForm.jobType}
                      onChange={(e) => handleInputChange('jobType', e.target.value)}
                      className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
                    >
                      <option value="Permanent">Permanent</option>
                      <option value="Intern">Intern</option>
                      <option value="Part-time">Part-time</option>
                    </select>
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-gray-500 dark:text-gray-400">Employee Role</label>
                    {(() => {
                      const isCustomRole = editForm.role && !PREDEFINED_ROLES.includes(editForm.role);
                      return (
                        <div className="space-y-2">
                          <select
                            className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
                            value={isCustomRole ? 'Other' : editForm.role}
                            onChange={(e) => {
                              const val = e.target.value;
                              const roleLower = (val || '').toLowerCase();
                              const isAutoDaily = DAILY_AUTO_ROLES.some(r => roleLower.includes(r));
                              if (val === 'Other') {
                                setEditForm(prev => ({
                                  ...prev,
                                  role: '',
                                  salaryCalculationType: isAutoDaily ? 'daily' : prev.salaryCalculationType,
                                  exemptClockInOut: isAutoDaily ? true : prev.exemptClockInOut
                                }));
                              } else {
                                setEditForm(prev => ({
                                  ...prev,
                                  role: val,
                                  salaryCalculationType: isAutoDaily ? 'daily' : (prev.salaryCalculationType === 'daily' ? 'daily' : 'hourly'),
                                  exemptClockInOut: isAutoDaily ? true : prev.exemptClockInOut
                                }));
                              }
                            }}
                          >
                            <optgroup label="Office & Management Roles">
                              <option value="Counselor">Counselor</option>
                              <option value="HR">HR</option>
                              <option value="Client Support">Client Support</option>
                              <option value="Admin">Admin</option>
                              <option value="Data Analyst">Data Analyst</option>
                              <option value="Sales Team">Sales Team</option>
                            </optgroup>
                            <optgroup label="Daily-Rated / Non-Clocking Roles (Chef, Driver, Maid, etc.)">
                              <option value="Chef">Chef (Safe/Cook)</option>
                              <option value="Driver">Driver</option>
                              <option value="Maid">Maid / Cleaning Staff</option>
                              <option value="Security / Guard">Security / Guard</option>
                              <option value="Housekeeping">Housekeeping</option>
                              <option value="Pantry">Pantry / Office Boy</option>
                            </optgroup>
                            <option value="Other">Other (Custom Role)</option>
                          </select>
                          {(isCustomRole || editForm.role === '' || !PREDEFINED_ROLES.includes(editForm.role)) && (
                            <input
                              type="text"
                              className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                              placeholder="Type custom role (e.g. Cook, Guard, Gardener)..."
                              value={editForm.role}
                              onChange={(e) => {
                                const val = e.target.value;
                                const roleLower = val.toLowerCase();
                                const isAutoDaily = DAILY_AUTO_ROLES.some(r => roleLower.includes(r));
                                setEditForm(prev => ({
                                  ...prev,
                                  role: val,
                                  salaryCalculationType: isAutoDaily ? 'daily' : prev.salaryCalculationType,
                                  exemptClockInOut: isAutoDaily ? true : prev.exemptClockInOut
                                }));
                              }}
                            />
                          )}
                        </div>
                      );
                    })()}
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-gray-500 dark:text-gray-400">Joining Date</label>
                    <input
                      type="date"
                      value={editForm.joiningDate}
                      onChange={(e) => handleInputChange('joiningDate', e.target.value)}
                      className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-blue-600 dark:text-blue-400 flex items-center justify-between">
                      <span>Salary & Status Effective Date</span>
                      <span className="text-[11px] font-normal text-gray-400 dark:text-gray-500">(Date calculation starts)</span>
                    </label>
                    <input
                      type="date"
                      value={editForm.salaryEffectiveDate || ''}
                      onChange={(e) => handleInputChange('salaryEffectiveDate', e.target.value)}
                      className="w-full px-4 py-3 bg-blue-50/50 dark:bg-blue-900/10 border border-blue-200 dark:border-blue-500/30 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 font-medium"
                    />
                  </div>
                </div>

                {/* Salary Calculation & Attendance Model */}
                <div className="space-y-2 pt-2 pb-1">
                  <label className="text-sm font-bold text-gray-500 dark:text-gray-400">Salary & Attendance Calculation Type</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div
                      onClick={() => setEditForm(prev => ({ ...prev, salaryCalculationType: 'hourly', exemptClockInOut: false }))}
                      className={`p-3.5 rounded-2xl border cursor-pointer transition-all ${
                        editForm.salaryCalculationType === 'hourly'
                          ? 'bg-blue-500/10 border-blue-500/40 text-blue-600 dark:text-blue-400 shadow-sm'
                          : 'bg-black/5 dark:bg-white/5 border-gray-200 dark:border-white/5 opacity-70 hover:opacity-100'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-bold text-xs mb-1">
                        <Clock size={15} /> Standard Hourly Clock-In
                      </div>
                      <p className="text-[11px] text-gray-500 dark:text-gray-400 leading-snug">
                        Requires daily clock in/out. Salary is calculated based on hours logged (255h target).
                      </p>
                    </div>

                    <div
                      onClick={() => setEditForm(prev => ({ ...prev, salaryCalculationType: 'daily', exemptClockInOut: true }))}
                      className={`p-3.5 rounded-2xl border cursor-pointer transition-all ${
                        editForm.salaryCalculationType === 'daily'
                          ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-600 dark:text-emerald-400 shadow-sm'
                          : 'bg-black/5 dark:bg-white/5 border-gray-200 dark:border-white/5 opacity-70 hover:opacity-100'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-bold text-xs mb-1">
                        <Calendar size={15} /> 30-Day Day-Wise (Chef, Driver, Maid)
                      </div>
                      <p className="text-[11px] text-gray-500 dark:text-gray-400 leading-snug">
                        No clock-in needed. Auto-present by default. Salary = (Monthly Salary / 30) × Present Days.
                      </p>
                    </div>
                  </div>
                </div>

                {staff?.salaryRevisions && staff.salaryRevisions.length > 0 && (
                  <div className="mt-4 p-4 rounded-2xl bg-blue-50/40 dark:bg-blue-950/20 border border-blue-100 dark:border-blue-900/30">
                    <h4 className="text-xs font-bold text-blue-800 dark:text-blue-300 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                      <TrendingUp size={14} /> Salary & Job Status Revisions History
                    </h4>
                    <div className="space-y-1.5 text-xs">
                      {(staff.salaryRevisions || []).map((rev, idx) => (
                        <div key={idx} className="flex justify-between items-center py-1 border-b border-gray-100 dark:border-white/5 last:border-0 text-gray-700 dark:text-gray-300">
                          <span className="font-semibold">{new Date(rev.effectiveDate).toLocaleDateString('en-IN')}:</span>
                          <span className="bg-white dark:bg-white/5 px-2 py-0.5 rounded border border-gray-200 dark:border-white/10">
                            {rev.jobType || 'Standard'} • ₹{Number(rev.monthlySalary || 0).toLocaleString('en-IN')}/month
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Bank Details */}
              <div className="space-y-4 pt-4 border-t border-gray-200 dark:border-white/10">
                <h3 className="text-xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
                  <IndianRupee size={20} />
                  Bank Details
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-gray-500 dark:text-gray-400">Account Holder Name</label>
                    <input
                      type="text"
                      value={editForm.accountHolder}
                      onChange={(e) => handleInputChange('accountHolder', e.target.value)}
                      className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                      placeholder="Enter account holder name"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-gray-500 dark:text-gray-400">Bank Name</label>
                    <input
                      type="text"
                      value={editForm.bankName}
                      onChange={(e) => handleInputChange('bankName', e.target.value)}
                      className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                      placeholder="Enter bank name"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-gray-500 dark:text-gray-400">Account Number</label>
                    <input
                      type="text"
                      value={editForm.accountNumber}
                      onChange={(e) => handleInputChange('accountNumber', e.target.value)}
                      className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                      placeholder="Enter account number"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-gray-500 dark:text-gray-400">IFSC Code</label>
                    <input
                      type="text"
                      value={editForm.ifscCode}
                      onChange={(e) => handleInputChange('ifscCode', e.target.value)}
                      className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                      placeholder="Enter IFSC code"
                    />
                  </div>
                </div>
              </div>

              {/* Documents */}
              <div className="space-y-4 pt-4 border-t border-gray-200 dark:border-white/10">
                <h3 className="text-xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
                  <Upload size={20} />
                  Documents
                </h3>
                
                {/* Upload New Document */}
                <div className="bg-gray-50 dark:bg-white/5 rounded-xl p-4 space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label className="text-sm font-bold text-gray-500 dark:text-gray-400">Document Name</label>
                      <input
                        type="text"
                        value={documentName}
                        onChange={(e) => setDocumentName(e.target.value)}
                        className="w-full px-4 py-3 bg-white dark:bg-gray-800 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                        placeholder="Enter document name"
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-bold text-gray-500 dark:text-gray-400">Select File</label>
                      <input
                        type="file"
                        accept=".jpg,.jpeg,.png,.pdf"
                        onChange={(e) => setSelectedFile(e.target.files[0])}
                        className="w-full px-4 py-3 bg-white dark:bg-gray-800 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100 dark:file:bg-blue-900 dark:file:text-blue-300"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleUploadDocument}
                    disabled={uploading || !selectedFile}
                    className="flex items-center gap-2 px-6 py-3 bg-gradient-to-r from-emerald-500 to-green-600 text-white rounded-xl font-semibold shadow-lg hover:shadow-xl transition-all disabled:opacity-50"
                  >
                    {uploading ? (
                      <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <Upload size={20} />
                    )}
                    {uploading ? 'Uploading...' : 'Upload Document'}
                  </button>
                </div>

                {/* Uploaded Documents List */}
                {staff && staff.documents && staff.documents.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300">Uploaded Documents</h4>
                    {(staff.documents || []).map((doc) => (
                      <div
                        key={doc._id}
                        className="flex items-center justify-between bg-white dark:bg-gray-800 border border-gray-200 dark:border-white/10 rounded-xl p-4"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 bg-blue-100 dark:bg-blue-900/30 rounded-lg flex items-center justify-center">
                            <Upload size={20} className="text-blue-600 dark:text-blue-400" />
                          </div>
                          <div>
                            <p className="font-semibold text-gray-900 dark:text-white">{doc.name}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <a
                            href={doc.path.startsWith('http') ? doc.path : `${window.location.protocol}//${window.location.hostname === 'localhost' ? 'localhost:45000' : 'backend.rizeworld.in'}${doc.path}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-4 py-2 text-sm font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/30 rounded-lg transition-colors"
                          >
                            View
                          </a>
                          <button
                            type="button"
                            onClick={() => handleDeleteDocument(doc._id)}
                            className="p-2 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-lg transition-colors"
                          >
                            <Trash2 size={18} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="pt-6 border-t border-gray-200 dark:border-white/10 flex gap-4 justify-end">
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  disabled={isSubmitting}
                  className="px-8 py-3 border border-gray-200 dark:border-white/10 rounded-xl text-gray-700 dark:text-gray-300 font-semibold hover:bg-gray-50 dark:hover:bg-white/10 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex items-center gap-2 px-8 py-3 bg-gradient-to-r from-blue-500 to-purple-500 text-white rounded-xl font-semibold shadow-lg hover:shadow-xl transition-all disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <>
                      <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save size={20} />
                      Save Changes
                    </>
                  )}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
      </AnimatePresence>
      
      {/* Full Image Lightbox Modal */}
      <AnimatePresence>
        {fullImageModal.isOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setFullImageModal({ isOpen: false, src: '', title: '' })}
              className="absolute inset-0 bg-black/80 backdrop-blur-md"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={{ duration: 0.2 }}
              className="relative max-w-4xl max-h-[90vh] z-10 flex flex-col items-center justify-center pointer-events-auto"
            >
              <button
                type="button"
                onClick={() => setFullImageModal({ isOpen: false, src: '', title: '' })}
                className="absolute -top-12 right-0 p-2 text-white/80 hover:text-white bg-white/10 hover:bg-white/20 rounded-full transition-colors cursor-pointer"
                title="Close"
              >
                <X size={24} />
              </button>
              <img
                src={fullImageModal.src}
                alt={fullImageModal.title || 'Profile Picture'}
                className="max-w-full max-h-[80vh] object-contain rounded-2xl shadow-2xl border border-white/20"
              />
              {fullImageModal.title && (
                <p className="mt-4 text-white font-bold text-sm sm:text-base tracking-wide bg-black/70 px-6 py-2 rounded-full border border-white/10 backdrop-blur-sm">
                  {fullImageModal.title}
                </p>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Bottom Padding */}
      <div className="h-8" />
    </motion.div>
  );
};

const StaffPerformanceWithAuth = (props) => {
  const [unlocked, setUnlocked] = useState(() => sessionStorage.getItem('salary_unlocked') === 'true');
  if (!unlocked) return <PerformancePasswordGate onUnlock={() => setUnlocked(true)} />;
  return <StaffPerformance {...props} />;
};

export default StaffPerformanceWithAuth;
