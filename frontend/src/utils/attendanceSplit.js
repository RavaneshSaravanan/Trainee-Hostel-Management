import { normalizeDateStr } from './validity.js';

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

export const ATTENDANCE_SHIFT_FILTERS = [
  { value: 'A', label: 'A' },
  { value: 'B', label: 'B' },
  { value: 'C', label: 'C' },
  { value: 'WO', label: 'Week Off' },
  { value: 'L', label: 'Leave' },
  { value: 'G', label: 'G' },
  { value: '12HRS', label: '12 Hours' },
];

export function normalizeAttendanceShiftCode(raw) {
  const clean = String(raw || '').trim().toUpperCase();
  if (!clean) return '';
  if (WEEK_OFF_CODES.has(clean)) return 'WO';
  if (LEAVE_CODES.has(clean)) return 'L';
  if (clean === '12 HOURS' || clean === '12 HRS' || clean === '12H') return '12HRS';
  return clean;
}

export function formatAttendanceShiftLabel(code) {
  const norm = normalizeAttendanceShiftCode(code);
  if (!norm) return '—';
  if (norm === 'WO') return 'Week Off';
  if (norm === 'L') return 'Leave';
  if (norm === '12HRS') return '12 Hours';
  if (norm === 'OUTING') return 'Outing';
  if (norm === 'ABSENT' || norm === 'AB') return 'Absent';
  return norm;
}

export function resolveMarkedAttendanceStatus(record) {
  const rawAttStatus = String(record?.attendanceStatus || '').trim().toUpperCase();
  if (rawAttStatus === 'PRESENT') return { category: 'PRESENT', label: 'Present' };
  if (rawAttStatus === 'WEEK OFF') return { category: 'WEEK_OFF', label: 'Week Off' };
  if (rawAttStatus === 'LEAVE') return { category: 'LEAVE', label: 'Leave' };
  if (rawAttStatus === 'ABSENT') return { category: 'ABSENT', label: 'Absent' };

  const code = String(record?.status || record?.shift || '').trim().toUpperCase();
  if (WEEK_OFF_CODES.has(code)) return { category: 'WEEK_OFF', label: 'Week Off' };
  if (LEAVE_CODES.has(code)) return { category: 'LEAVE', label: 'Leave' };
  if (ABSENT_CODES.has(code)) return { category: 'ABSENT', label: 'Absent' };
  if (PRESENT_CODES.has(code)) return { category: 'PRESENT', label: 'Present' };
  if (record?.shift) return { category: 'PRESENT', label: 'Present' };
  return { category: 'PRESENT', label: 'Present' };
}

export function formatAttendanceTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '—';
  try {
    return d.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });
  } catch {
    return d.toLocaleTimeString();
  }
}

/**
 * Splits eligible trainees + actual Attendance records for `date` into two mutually exclusive lists:
 *   - markedList: trainees who have submitted attendance for the selected date
 *   - notMarkedList: eligible trainees who have not submitted attendance for the selected date
 * Preserves Week Off and Leave as distinct status categories (never misclassified as Absent).
 */
export function buildDailyAttendanceSplit(
  db = {},
  { date = '', hostel = '', shift = '', q = '' } = {}
) {
  const trainees = Array.isArray(db.trainees) ? db.trainees : [];
  const attendance = Array.isArray(db.attendance) ? db.attendance : [];
  const cleanDate = String(date || '').trim();
  const cleanHostel = String(hostel || '').trim().toLowerCase();
  const cleanShift = normalizeAttendanceShiftCode(shift);
  const cleanQ = String(q || '').trim().toLowerCase();

  // Index trainees for fast canonical lookup
  const byTid = new Map();
  const byQid = new Map();
  const byHid = new Map();
  for (const t of trainees) {
    if (t.traineeId) byTid.set(String(t.traineeId).trim().toUpperCase(), t);
    if (t.qrId) byQid.set(String(t.qrId).trim().toUpperCase(), t);
    if (t.hostelId) byHid.set(String(t.hostelId).trim().toUpperCase(), t);
  }

  const canonicalKeyOfTrainee = (t) =>
    String(t._id || t.traineeId || t.qrId || t.hostelId || t.name || '').toUpperCase();

  const resolveTraineeFromAtt = (att) => {
    const tid = String(att?.traineeId || '').trim().toUpperCase();
    const qid = String(att?.qrId || '').trim().toUpperCase();
    return (
      (tid && byTid.get(tid)) ||
      (qid && byQid.get(qid)) ||
      (tid && byQid.get(tid)) ||
      (qid && byTid.get(qid)) ||
      null
    );
  };

  // Group day's attendance records by canonical trainee key (latest first)
  const dayRecords = attendance
    .filter((a) => String(a?.date || '').trim() === cleanDate)
    .sort((a, b) => {
      const ta = new Date(a?.scannedAt || a?.createdAt || 0).getTime();
      const tb = new Date(b?.scannedAt || b?.createdAt || 0).getTime();
      return tb - ta;
    });

  const attByCanonicalKey = new Map();
  for (const att of dayRecords) {
    const matched = resolveTraineeFromAtt(att);
    const key = matched
      ? canonicalKeyOfTrainee(matched)
      : `RAW:${String(att.traineeId || att.qrId || `${att.hostel}-${att.roomNo}`).toUpperCase()}`;
    if (!attByCanonicalKey.has(key)) {
      attByCanonicalKey.set(key, { trainee: matched, records: [] });
    }
    attByCanonicalKey.get(key).records.push(att);
  }

  const matchesFilters = ({ traineeId, qrId, hostelId, traineeName, hostelName }) => {
    if (cleanHostel && String(hostelName || '').trim().toLowerCase() !== cleanHostel) {
      return false;
    }
    if (cleanQ) {
      const hay = [traineeId, qrId, hostelId, traineeName].map((v) => String(v || '').toLowerCase());
      if (!hay.some((v) => v.includes(cleanQ))) {
        return false;
      }
    }
    return true;
  };

  const markedList = [];
  const notMarkedList = [];
  const markedKeys = new Set();

  // 1. Build LEFT SIDE (Attendance Marked)
  for (const [key, entry] of attByCanonicalKey.entries()) {
    const { trainee, records } = entry;
    markedKeys.add(key);

    const chosenAtt = cleanShift
      ? records.find((r) => normalizeAttendanceShiftCode(r.shift || r.status) === cleanShift)
      : records[0];

    // If a trainee has attendance on this date under another shift while a different shift filter is active,
    // still exclude them from Not Marked (no duplicate/contradictory appearance across lists)
    if (!chosenAtt) continue;

    const traineeId = String(trainee?.traineeId || chosenAtt.traineeId || trainee?.qrId || chosenAtt.qrId || '—').trim();
    const traineeName = String(trainee?.name || chosenAtt.traineeName || chosenAtt.traineeId || 'Unknown Trainee').trim();
    const hostelName = String(chosenAtt.hostel || trainee?.hostel || '').trim() || 'Unallocated';
    const roomNo = String(chosenAtt.roomNo || trainee?.roomNo || '').trim() || '—';

    if (
      !matchesFilters({
        traineeId,
        qrId: trainee?.qrId || chosenAtt.qrId,
        hostelId: trainee?.hostelId || chosenAtt.hostelId,
        traineeName,
        hostelName,
      })
    ) {
      continue;
    }

    const shiftCode = normalizeAttendanceShiftCode(chosenAtt.shift || chosenAtt.status);
    const { category, label } = resolveMarkedAttendanceStatus(chosenAtt);
    const submittedAt = chosenAtt.scannedAt || chosenAtt.createdAt || null;

    markedList.push({
      key,
      traineeId,
      qrId: trainee?.qrId || chosenAtt.qrId || '',
      traineeName,
      hostelName,
      roomNo,
      shiftCode,
      shiftLabel: formatAttendanceShiftLabel(shiftCode),
      statusCategory: category,
      attendanceStatus: label,
      submittedAt: submittedAt ? new Date(submittedAt).toISOString() : '',
      submissionTime: formatAttendanceTime(submittedAt),
    });
  }

  // 2. Build RIGHT SIDE (Attendance Not Marked)
  for (const t of trainees) {
    const key = canonicalKeyOfTrainee(t);
    if (markedKeys.has(key)) continue;

    // Exclude inactive/ineligible trainees
    if (
      INELIGIBLE_STATUSES.includes(t.hostelStatus) ||
      t.approvalStatus === 'REJECTED' ||
      t.employmentStatus === 'RESIGNED'
    ) {
      continue;
    }

    // Must have joined on or before selected date
    const joined = normalizeDateStr(t.joiningDate);
    if (joined && cleanDate && joined > cleanDate) {
      continue;
    }

    const hostelName = String(t.hostel || '').trim();
    const roomNo = String(t.roomNo || '').trim();
    // Require hostel/room allocation for eligible hostel attendance roster
    if (!hostelName && !roomNo) {
      continue;
    }

    const assignedRaw = t.assignedShift || t.shift || '';
    const assignedShiftCode = normalizeAttendanceShiftCode(assignedRaw);
    if (cleanShift && assignedShiftCode && assignedShiftCode !== cleanShift) {
      continue;
    }

    const traineeId = String(t.traineeId || t.qrId || t.hostelId || '—').trim();
    const traineeName = String(t.name || '—').trim();

    if (
      !matchesFilters({
        traineeId,
        qrId: t.qrId,
        hostelId: t.hostelId,
        traineeName,
        hostelName: hostelName || 'Unallocated',
      })
    ) {
      continue;
    }

    notMarkedList.push({
      key,
      traineeId,
      qrId: t.qrId || '',
      traineeName,
      hostelName: hostelName || 'Unallocated',
      roomNo: roomNo || '—',
      assignedShift: assignedShiftCode ? formatAttendanceShiftLabel(assignedShiftCode) : 'Not Assigned',
      status: 'Not Marked',
    });
  }

  // Deterministic sort: Hostel, Room, Name
  const sortByHostelRoomName = (a, b) => {
    const hc = a.hostelName.localeCompare(b.hostelName);
    if (hc !== 0) return hc;
    const rc = a.roomNo.localeCompare(b.roomNo, undefined, { numeric: true });
    if (rc !== 0) return rc;
    return a.traineeName.localeCompare(b.traineeName);
  };
  markedList.sort(sortByHostelRoomName);
  notMarkedList.sort(sortByHostelRoomName);

  const presentCount = markedList.filter((m) => m.statusCategory === 'PRESENT').length;
  const weekOffCount = markedList.filter((m) => m.statusCategory === 'WEEK_OFF').length;
  const leaveCount = markedList.filter((m) => m.statusCategory === 'LEAVE').length;
  const absentCount = markedList.filter((m) => m.statusCategory === 'ABSENT').length;

  return {
    date: cleanDate,
    markedList,
    notMarkedList,
    summary: {
      totalEligibleTrainees: markedList.length + notMarkedList.length,
      markedCount: markedList.length,
      notMarkedCount: notMarkedList.length,
      presentCount,
      weekOffCount,
      leaveCount,
      absentCount,
    },
  };
}

const PRESENT_SUMMARY_CODES = ['A', 'B', 'C', 'G', '12HRS'];

/**
 * Computes Present Today & Absent Today counts for Dashboard/exports:
 * Uses deduplicated attendance categories (A/B/C/G/12HRS/P -> Present;
 * ABSENT/AB/OUTING/TEMPORARY VACATE -> Absent; Week Off & Leave kept separate)
 * and optionally folds in global Daily Summary manual overrides when unfiltered.
 */
export function getAttendancePresentAbsentCounts(
  db = {},
  { date = '', hostel = '', allowManual = true } = {}
) {
  const split = buildDailyAttendanceSplit(db, { date, hostel });
  let presentToday = split.summary.presentCount;
  let absentToday = split.summary.absentCount;

  const cleanDate = String(date || '').trim();
  const manual = allowManual && !hostel ? ((db.dailySummary || {})[cleanDate] || {}).manual : null;

  if (manual && typeof manual === 'object') {
    const rawCounts = Object.fromEntries(
      [...PRESENT_SUMMARY_CODES, 'OUTING'].map((code) => [code, 0])
    );
    for (const rec of Array.isArray(db.attendance) ? db.attendance : []) {
      if (String(rec?.date || '').trim() !== cleanDate) continue;
      const code = normalizeAttendanceShiftCode(rec.status || rec.shift);
      if (rawCounts[code] !== undefined) rawCounts[code] += 1;
    }

    for (const code of PRESENT_SUMMARY_CODES) {
      const m = manual[code];
      if (m !== undefined && m !== '' && m !== null && Number.isFinite(Number(m))) {
        presentToday += Number(m) - rawCounts[code];
      }
    }
    const mOut = manual.OUTING;
    if (mOut !== undefined && mOut !== '' && mOut !== null && Number.isFinite(Number(mOut))) {
      absentToday += Number(mOut) - rawCounts.OUTING;
    }
  }

  return {
    split,
    presentToday: Math.max(0, presentToday),
    absentToday: Math.max(0, absentToday),
  };
}
