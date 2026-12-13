import XLSX from 'xlsx';
import { Hostel } from '../models/Hostel.js';
import { Trainee } from '../models/Trainee.js';
import { Attendance } from '../models/Attendance.js';
import { Leave } from '../models/Leave.js';
import { OutingVacate } from '../models/OutingVacate.js';
import { todayStr, normalizeDateStr } from '../utils/validity.js';

const INELIGIBLE_STATUSES = [
  'PENDING REVIEW',
  'PENDING_APPROVAL',
  'REJECTED',
  'RESIGNED',
  'PERMANENT VACATE',
  'INACTIVE',
];

const PRESENT_CODES = new Set(['A', 'B', 'C', 'G', '12HRS', '12 HOURS', '12H', 'P', 'PRESENT']);
const WEEK_OFF_CODES = new Set(['WO', 'WEEK OFF', 'WEEK_OFF', 'WEEKOFF']);
const LEAVE_CODES = new Set(['L', 'LEAVE']);
const ABSENT_CODES = new Set(['ABSENT', 'AB', 'OUTING', 'TEMPORARY VACATE']);

const AVAILABLE_SHIFTS = [
  { id: 'A', label: 'A' },
  { id: 'B', label: 'B' },
  { id: 'C', label: 'C' },
  { id: 'WO', label: 'Week Off' },
  { id: 'L', label: 'Leave' },
  { id: 'G', label: 'G' },
  { id: '12HRS', label: '12 Hours' },
];

export function formatShiftDisplay(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return '—';
  if (clean === 'WO' || clean === 'WEEK OFF') return 'Week Off';
  if (clean === 'L' || clean === 'LEAVE') return 'Leave';
  if (clean === '12HRS' || clean === '12 HOURS') return '12 Hours';
  if (clean === 'OUTING') return 'Outing';
  if (clean === 'ABSENT' || clean === 'AB') return 'Absent';
  if (['A', 'B', 'C', 'G'].includes(clean)) return clean;
  return clean;
}

function normalizeShiftCode(raw) {
  const clean = String(raw || '').trim().toUpperCase();
  if (clean === 'WEEK OFF' || clean === 'WEEK_OFF' || clean === 'WEEKOFF') return 'WO';
  if (clean === 'LEAVE') return 'L';
  if (clean === '12 HOURS' || clean === '12 HRS' || clean === '12H') return '12HRS';
  return clean;
}

function classifyAttendanceRecord(record) {
  const attStatusRaw = String(record?.attendanceStatus || '').trim().toUpperCase();
  if (attStatusRaw === 'PRESENT') return 'PRESENT';
  if (attStatusRaw === 'WEEK OFF') return 'WEEK_OFF';
  if (attStatusRaw === 'LEAVE') return 'LEAVE';
  if (attStatusRaw === 'ABSENT') return 'ABSENT';

  const code = String(record?.status || record?.shift || '').trim().toUpperCase();
  if (WEEK_OFF_CODES.has(code)) return 'WEEK_OFF';
  if (LEAVE_CODES.has(code)) return 'LEAVE';
  if (ABSENT_CODES.has(code)) return 'ABSENT';
  if (PRESENT_CODES.has(code)) return 'PRESENT';
  if (record?.shift) return 'PRESENT';
  return 'UNMARKED';
}

function categoryToLabel(cat) {
  if (cat === 'PRESENT') return 'Present';
  if (cat === 'ABSENT') return 'Absent';
  if (cat === 'WEEK_OFF') return 'Week Off';
  if (cat === 'LEAVE') return 'Leave';
  return 'Not Marked';
}

function normalizeStatusFilter(raw) {
  const key = String(raw || '').trim().toUpperCase().replace(/[\s_-]+/g, ' ');
  if (!key || key === 'ALL' || key === 'ALL STATUSES') return '';
  if (key === 'PRESENT') return 'PRESENT';
  if (key === 'ABSENT') return 'ABSENT';
  if (key === 'WEEK OFF' || key === 'WO') return 'WEEK_OFF';
  if (key === 'LEAVE' || key === 'L') return 'LEAVE';
  if (key === 'NOT MARKED' || key === 'UNMARKED') return 'UNMARKED';
  return key;
}

function formatSubmissionTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '—';
  try {
    return d.toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });
  } catch {
    return d.toLocaleTimeString();
  }
}

function isTraineeKeyMatch(t, record) {
  if (!t || !record) return false;
  if (t.traineeId && record.traineeId && String(t.traineeId).toUpperCase() === String(record.traineeId).toUpperCase()) {
    return true;
  }
  if (t.qrId && record.qrId && String(t.qrId).toUpperCase() === String(record.qrId).toUpperCase()) {
    return true;
  }
  return false;
}

function hasOverlapOnDate(record, date) {
  const start = normalizeDateStr(record.outDate || record.fromDate || record.date);
  if (!start || start > date) return false;
  if (record.isCompleted) {
    const end = normalizeDateStr(record.inDate || record.toDate || record.expectedReturn);
    if (end && end < date) return false;
  }
  return true;
}

function calcAttendancePercentage(totalEligible, presentCount, weekOffCount, leaveCount) {
  const denom = Math.max(0, totalEligible - weekOffCount - leaveCount);
  if (denom <= 0) return 0;
  return Math.round((presentCount / denom) * 100);
}

/**
 * Computes hostel-wise daily attendance from MongoDB distinguishing:
 * Present, Absent, Week Off, Leave, and Not Marked.
 * Attendance percentage excludes Week Off and Leave from the denominator.
 */
export async function buildHostelAttendanceReport({
  date = '',
  hostel = '',
  shift = '',
  status = '',
  q = '',
} = {}) {
  const today = todayStr();
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '').trim())
    ? String(date).trim()
    : today;
  const cleanHostel = String(hostel || '').trim();
  const cleanShift = shift ? normalizeShiftCode(shift) : '';
  const cleanStatusFilter = normalizeStatusFilter(status);
  const cleanSearch = String(q || '').trim();
  const searchLower = cleanSearch.toLowerCase();

  const [hostels, allTrainees, dayAttendance, leaves, outings] = await Promise.all([
    Hostel.find({}).sort({ name: 1 }).lean(),
    Trainee.find(
      {},
      'traineeId qrId hostelId name hostel roomNo hostelStatus approvalStatus employmentStatus joiningDate'
    ).lean(),
    Attendance.find({ date: cleanDate }).sort({ scannedAt: -1, createdAt: -1 }).lean(),
    Leave.find({}).lean(),
    OutingVacate.find({}).lean(),
  ]);

  const traineeByKey = new Map();
  for (const t of allTrainees) {
    if (t.traineeId) traineeByKey.set(`TID:${String(t.traineeId).toUpperCase()}`, t);
    if (t.qrId) traineeByKey.set(`QID:${String(t.qrId).toUpperCase()}`, t);
    if (t.hostelId) traineeByKey.set(`HID:${String(t.hostelId).toUpperCase()}`, t);
  }

  const resolveTrainee = (att) => {
    const tid = String(att?.traineeId || '').trim().toUpperCase();
    const qid = String(att?.qrId || '').trim().toUpperCase();
    return (
      (tid && traineeByKey.get(`TID:${tid}`)) ||
      (qid && traineeByKey.get(`QID:${qid}`)) ||
      (tid && traineeByKey.get(`QID:${tid}`)) ||
      (qid && traineeByKey.get(`TID:${qid}`)) ||
      null
    );
  };

  // Deduplicate attendance documents by canonical trainee key
  const traineeAttendanceMap = new Map();
  for (const att of dayAttendance) {
    const matchedTrainee = resolveTrainee(att);
    const canonicalKey = matchedTrainee
      ? String(matchedTrainee._id)
      : `RAW:${String(att.traineeId || att.qrId || att._id).toUpperCase()}`;
    if (!traineeAttendanceMap.has(canonicalKey)) {
      traineeAttendanceMap.set(canonicalKey, { trainee: matchedTrainee, records: [] });
    }
    traineeAttendanceMap.get(canonicalKey).records.push(att);
  }

  const isActiveRecord = (rec) => {
    const st = String(rec?.status || '').toUpperCase();
    const wf = String(rec?.workflowStep || '').toUpperCase();
    if (['CANCELLED', 'REJECTED', 'PENDING'].includes(st)) return false;
    // Approved-only applications that have not departed yet do not mark the trainee absent/on leave
    if (st === 'APPROVED' && wf === 'APPROVED' && !rec?.departedAt) return false;
    return true;
  };

  const detectLeaveOrOuting = (t) => {
    const onLegacyLeave = leaves.some(
      (l) => l.status !== 'CANCELLED' && l.status !== 'REJECTED' && isTraineeKeyMatch(t, l) && hasOverlapOnDate(l, cleanDate)
    );
    const onNewLeave = outings.some(
      (o) =>
        ['LEAVE', 'TEMPORARY VACATE'].includes(o.type) &&
        isActiveRecord(o) &&
        isTraineeKeyMatch(t, o) &&
        hasOverlapOnDate(o, cleanDate)
    );
    if (onNewLeave || onLegacyLeave) return { code: 'L', category: 'LEAVE', label: 'Leave' };

    const onOuting = outings.some(
      (o) =>
        o.type === 'OUTING' &&
        isActiveRecord(o) &&
        isTraineeKeyMatch(t, o) &&
        hasOverlapOnDate(o, cleanDate)
    );
    if (onOuting) return { code: 'OUTING', category: 'ABSENT', label: 'Outing' };

    if (cleanDate === today && ['ON LEAVE', 'OUTING', 'TEMPORARY VACATE'].includes(t.hostelStatus)) {
      if (t.hostelStatus === 'ON LEAVE') {
        return { code: 'L', category: 'LEAVE', label: 'Leave' };
      }
      return { code: 'OUTING', category: 'ABSENT', label: 'Outing' };
    }
    return null;
  };

  const rows = [];
  const seenKeys = new Set();

  // 1. Process all trainees who have Attendance records on cleanDate
  for (const [canonicalKey, entry] of traineeAttendanceMap.entries()) {
    seenKeys.add(canonicalKey);
    const { trainee, records } = entry;

    const chosenAtt = cleanShift
      ? records.find((r) => normalizeShiftCode(r.shift || r.status) === cleanShift)
      : records[0];

    if (!chosenAtt) continue;

    const shiftCode = normalizeShiftCode(chosenAtt.shift || chosenAtt.status);
    const category = classifyAttendanceRecord(chosenAtt);
    const hostelName = String(chosenAtt.hostel || trainee?.hostel || '').trim() || 'Unallocated';
    const roomNo = String(chosenAtt.roomNo || trainee?.roomNo || '').trim() || '—';
    const idNo = String(trainee?.traineeId || chosenAtt.traineeId || trainee?.qrId || chosenAtt.qrId || '—').trim();
    const traineeName = String(trainee?.name || chosenAtt.traineeName || chosenAtt.traineeId || 'Unknown Trainee').trim();
    const submittedAt = chosenAtt.scannedAt || chosenAtt.createdAt || null;

    rows.push({
      key: canonicalKey,
      idNo,
      traineeId: trainee?.traineeId || chosenAtt.traineeId || '',
      qrId: trainee?.qrId || chosenAtt.qrId || '',
      hostelId: trainee?.hostelId || chosenAtt.hostelId || '',
      traineeName,
      hostelName,
      roomNo,
      shiftCode,
      shift: formatShiftDisplay(shiftCode),
      attendanceCategory: category,
      attendanceStatus: categoryToLabel(category),
      attendanceDate: cleanDate,
      submittedAt: submittedAt ? new Date(submittedAt).toISOString() : '',
      submissionTime: formatSubmissionTime(submittedAt),
    });
  }

  // 2. Process eligible resident trainees without an Attendance record on cleanDate
  for (const t of allTrainees) {
    const canonicalKey = String(t._id);
    if (seenKeys.has(canonicalKey)) continue;

    if (INELIGIBLE_STATUSES.includes(t.hostelStatus) || t.approvalStatus === 'REJECTED' || t.employmentStatus === 'RESIGNED') {
      continue;
    }

    const joined = normalizeDateStr(t.joiningDate);
    if (joined && joined > cleanDate) {
      continue;
    }

    const leaveOrOuting = detectLeaveOrOuting(t);
    if (cleanShift) {
      if (!leaveOrOuting || leaveOrOuting.code !== cleanShift) continue;
    }

    const hostelName = String(t.hostel || '').trim() || 'Unallocated';
    if (hostelName === 'Unallocated' && !t.roomNo && !leaveOrOuting) {
      continue;
    }

    const roomNo = String(t.roomNo || '').trim() || '—';
    const idNo = String(t.traineeId || t.qrId || t.hostelId || '—').trim();
    const category = leaveOrOuting ? leaveOrOuting.category : 'UNMARKED';
    const shiftCode = leaveOrOuting ? leaveOrOuting.code : '';

    rows.push({
      key: canonicalKey,
      idNo,
      traineeId: t.traineeId || '',
      qrId: t.qrId || '',
      hostelId: t.hostelId || '',
      traineeName: String(t.name || '—').trim(),
      hostelName,
      roomNo,
      shiftCode,
      shift: leaveOrOuting ? leaveOrOuting.label : '—',
      attendanceCategory: category,
      attendanceStatus: categoryToLabel(category),
      attendanceDate: cleanDate,
      submittedAt: '',
      submissionTime: '—',
    });
  }

  const hasConfirmedRecords = rows.some((r) => r.attendanceCategory !== 'UNMARKED');
  const hasAttendanceForDate = dayAttendance.length > 0 || hasConfirmedRecords;

  // Apply Hostel, Shift, Attendance Status, and Search filters together
  const filteredRows = rows.filter((row) => {
    if (cleanHostel && row.hostelName.toLowerCase() !== cleanHostel.toLowerCase()) {
      return false;
    }
    if (cleanShift && row.shiftCode !== cleanShift) {
      return false;
    }
    if (cleanStatusFilter && row.attendanceCategory !== cleanStatusFilter) {
      return false;
    }
    if (searchLower) {
      const hay = [row.idNo, row.traineeId, row.qrId, row.hostelId, row.traineeName]
        .map((v) => String(v || '').toLowerCase());
      if (!hay.some((v) => v.includes(searchLower))) {
        return false;
      }
    }
    return true;
  });

  filteredRows.sort((a, b) => {
    const hc = a.hostelName.localeCompare(b.hostelName);
    if (hc !== 0) return hc;
    const rc = a.roomNo.localeCompare(b.roomNo, undefined, { numeric: true });
    if (rc !== 0) return rc;
    return a.traineeName.localeCompare(b.traineeName);
  });

  const configuredHostelNames = hostels.map((h) => h.name).filter(Boolean);
  const rowHostelNames = Array.from(new Set(filteredRows.map((r) => r.hostelName)));

  let orderedHostels = [];
  if (cleanHostel) {
    const matchedConfigured = configuredHostelNames.find((n) => n.toLowerCase() === cleanHostel.toLowerCase());
    orderedHostels = [matchedConfigured || cleanHostel];
  } else {
    const seenH = new Set();
    for (const name of configuredHostelNames) {
      if (!seenH.has(name.toLowerCase())) {
        seenH.add(name.toLowerCase());
        orderedHostels.push(name);
      }
    }
    for (const name of rowHostelNames) {
      if (!seenH.has(name.toLowerCase())) {
        seenH.add(name.toLowerCase());
        orderedHostels.push(name);
      }
    }
  }

  const hasNarrowFilter = Boolean(searchLower || cleanShift || cleanStatusFilter);
  const hostelGroups = [];
  for (const hName of orderedHostels) {
    const records = filteredRows.filter((r) => r.hostelName.toLowerCase() === hName.toLowerCase());
    if (hasNarrowFilter && records.length === 0 && !cleanHostel) {
      continue;
    }

    const totalEligibleTrainees = records.length;
    const presentCount = records.filter((r) => r.attendanceCategory === 'PRESENT').length;
    const absentCount = records.filter((r) => r.attendanceCategory === 'ABSENT').length;
    const weekOffCount = records.filter((r) => r.attendanceCategory === 'WEEK_OFF').length;
    const leaveCount = records.filter((r) => r.attendanceCategory === 'LEAVE').length;
    const notMarkedCount = records.filter((r) => r.attendanceCategory === 'UNMARKED').length;
    const attendancePercentage = calcAttendancePercentage(
      totalEligibleTrainees,
      presentCount,
      weekOffCount,
      leaveCount
    );

    hostelGroups.push({
      hostelName: hName,
      summary: {
        hostelName: hName,
        totalEligibleTrainees,
        totalTrainees: totalEligibleTrainees,
        presentCount,
        absentCount,
        weekOffCount,
        leaveCount,
        notMarkedCount,
        attendancePercentage,
      },
      records,
    });
  }

  const totalTrainees = filteredRows.length;
  const presentTrainees = filteredRows.filter((r) => r.attendanceCategory === 'PRESENT').length;
  const absentTrainees = filteredRows.filter((r) => r.attendanceCategory === 'ABSENT').length;
  const weekOffTrainees = filteredRows.filter((r) => r.attendanceCategory === 'WEEK_OFF').length;
  const leaveTrainees = filteredRows.filter((r) => r.attendanceCategory === 'LEAVE').length;
  const notMarkedTrainees = filteredRows.filter((r) => r.attendanceCategory === 'UNMARKED').length;
  const attendancePercentage = calcAttendancePercentage(
    totalTrainees,
    presentTrainees,
    weekOffTrainees,
    leaveTrainees
  );

  return {
    ok: true,
    date: cleanDate,
    filters: {
      date: cleanDate,
      hostel: cleanHostel,
      shift: cleanShift,
      status: cleanStatusFilter,
      q: cleanSearch,
    },
    hasAttendanceForDate,
    availableHostels: configuredHostelNames,
    availableShifts: AVAILABLE_SHIFTS,
    summary: {
      totalTrainees,
      presentTrainees,
      absentTrainees,
      weekOffTrainees,
      leaveTrainees,
      notMarkedTrainees,
      totalHostels: hostelGroups.length,
      attendancePercentage,
    },
    hostelSummaries: hostelGroups.map((g) => g.summary),
    hostelGroups,
  };
}

/**
 * Generates an Excel (.xlsx) workbook buffer matching the active filters and report data.
 */
export function buildAttendanceExcelBuffer(report) {
  const wb = XLSX.utils.book_new();
  const hostelScope = report.filters?.hostel || 'All Hostels';
  const shiftScope = report.filters?.shift ? formatShiftDisplay(report.filters.shift) : 'All Shifts';
  const statusScope = report.filters?.status ? categoryToLabel(report.filters.status) : 'All Statuses';
  const searchScope = report.filters?.q || 'None';

  // ---------------- Sheet 1: Attendance Summary ----------------
  const summaryAoa = [
    ['APOLLO TYRES LTD — HOSTEL-WISE DAILY ATTENDANCE SUMMARY'],
    [
      `Attendance Date: ${report.date}`,
      `Hostel: ${hostelScope}`,
      `Shift: ${shiftScope}`,
      `Status: ${statusScope}`,
      `Search: ${searchScope}`,
    ],
    [],
    [
      'Attendance Date',
      'Hostel Name',
      'Total Eligible Trainees',
      'Present',
      'Absent',
      'Week Off',
      'Leave',
      'Not Marked',
      'Attendance Percentage',
    ],
  ];

  for (const s of report.hostelSummaries || []) {
    summaryAoa.push([
      report.date,
      s.hostelName,
      s.totalEligibleTrainees,
      s.presentCount,
      s.absentCount,
      s.weekOffCount,
      s.leaveCount,
      s.notMarkedCount,
      `${s.attendancePercentage}%`,
    ]);
  }

  summaryAoa.push([]);
  summaryAoa.push([
    report.date,
    'TOTAL / OVERALL',
    report.summary.totalTrainees,
    report.summary.presentTrainees,
    report.summary.absentTrainees,
    report.summary.weekOffTrainees,
    report.summary.leaveTrainees,
    report.summary.notMarkedTrainees,
    `${report.summary.attendancePercentage}%`,
  ]);

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa);
  wsSummary['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 8 } }];
  wsSummary['!cols'] = [
    { wch: 18 }, // Attendance Date
    { wch: 30 }, // Hostel Name
    { wch: 24 }, // Total Eligible Trainees
    { wch: 12 }, // Present
    { wch: 12 }, // Absent
    { wch: 12 }, // Week Off
    { wch: 12 }, // Leave
    { wch: 14 }, // Not Marked
    { wch: 24 }, // Attendance Percentage
  ];
  wsSummary['!rows'] = [{ hpt: 26 }, { hpt: 20 }, { hpt: 10 }, { hpt: 24 }];
  wsSummary['!views'] = [{ state: 'frozen', ySplit: 4 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Attendance Summary');

  // ---------------- Sheet 2: Detailed Attendance ----------------
  const detailAoa = [
    ['APOLLO TYRES LTD — DETAILED HOSTEL-WISE DAILY ATTENDANCE REPORT'],
    [`Attendance Date: ${report.date}   |   Hostel: ${hostelScope}   |   Shift: ${shiftScope}   |   Status: ${statusScope}`],
    [],
    ['ID No', 'Trainee Name', 'Hostel Name', 'Room No', 'Shift', 'Attendance Status', 'Attendance Date', 'Submission Time'],
  ];

  const detailRows = [];
  for (const group of report.hostelGroups || []) {
    for (const rec of group.records || []) {
      detailRows.push([
        rec.idNo,
        rec.traineeName,
        rec.hostelName,
        rec.roomNo,
        rec.shift,
        rec.attendanceStatus,
        rec.attendanceDate,
        rec.submissionTime || '—',
      ]);
    }
  }

  if (detailRows.length === 0) {
    detailAoa.push(['—', 'No attendance records match the selected date and filters.', hostelScope, '—', shiftScope, statusScope, report.date, '—']);
  } else {
    detailAoa.push(...detailRows);
  }

  const wsDetail = XLSX.utils.aoa_to_sheet(detailAoa);
  wsDetail['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 7 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 7 } },
  ];
  wsDetail['!cols'] = [
    { wch: 16 }, // ID No
    { wch: 28 }, // Trainee Name
    { wch: 28 }, // Hostel Name
    { wch: 14 }, // Room No
    { wch: 16 }, // Shift
    { wch: 18 }, // Attendance Status
    { wch: 18 }, // Attendance Date
    { wch: 18 }, // Submission Time
  ];
  wsDetail['!rows'] = [{ hpt: 26 }, { hpt: 20 }, { hpt: 10 }, { hpt: 24 }];
  wsDetail['!views'] = [{ state: 'frozen', ySplit: 4 }];
  wsDetail['!autofilter'] = { ref: `A4:H${Math.max(4, 4 + detailRows.length)}` };
  XLSX.utils.book_append_sheet(wb, wsDetail, 'Detailed Attendance');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}
