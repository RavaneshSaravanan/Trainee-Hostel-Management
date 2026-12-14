import { todayStr } from './validity.js';

export function normalizeApplicationType(rawType) {
  const clean = String(rawType || '').trim().toUpperCase();
  if (clean === 'LEAVE' || clean === 'TEMPORARY VACATE' || clean === 'TEMP_VACATE') return 'LEAVE';
  if (clean === 'PERMANENT VACATE' || clean === 'PERMANENT_VACATE') return 'PERMANENT VACATE';
  return 'OUTING';
}

export function isLeaveRecordType(rawType) {
  const clean = String(rawType || '').trim().toUpperCase();
  return clean === 'LEAVE' || clean === 'TEMPORARY VACATE';
}

/**
 * Computes effective display/operational status for Outing, Leave (formerly Temporary Vacate),
 * and Permanent Vacate applications, preserving compatibility with historical OutingVacate rows.
 */
export function getEffectiveApplicationStatus(rec, now = new Date()) {
  if (!rec) return 'OUT';
  const type = normalizeApplicationType(rec.type || rec.movementType);
  const rawStatus = String(rec.status || '').trim().toUpperCase();
  const wf = String(rec.workflowStep || '').trim().toUpperCase();

  if (type === 'PERMANENT VACATE') {
    if (rawStatus === 'PENDING') return 'PENDING';
    if (rawStatus === 'REJECTED') return 'REJECTED';
    if (rawStatus === 'COMPLETED' || wf === 'COMPLETED' || rec.isCompleted) {
      return 'COMPLETED';
    }
    return 'APPROVED';
  }

  // Outing & Leave movement transactions use OUT / IN workflow
  if (
    rawStatus === 'IN' ||
    rawStatus === 'RETURNED' ||
    wf === 'IN' ||
    wf === 'RETURNED' ||
    rec.isCompleted ||
    Boolean(rec.inTime) ||
    Boolean(rec.inDateTime)
  ) {
    return 'IN';
  }

  // Preserve historical non-departed legacy records without blocking new scans
  if (rawStatus === 'REJECTED') return 'REJECTED';
  if (rawStatus === 'PENDING') return 'PENDING';
  if (rawStatus === 'APPROVED' && wf === 'APPROVED' && !rec.departedAt && !rec.outDateTime) {
    return 'APPROVED';
  }

  return 'OUT';
}

export function isActiveOutTransaction(rec) {
  if (!rec) return false;
  const type = normalizeApplicationType(rec.type || rec.movementType);
  if (type === 'PERMANENT VACATE') return false;
  return getEffectiveApplicationStatus(rec) === 'OUT';
}

export function isOverdueMovement(rec, now = new Date()) {
  if (!isActiveOutTransaction(rec)) return false;
  if (rec.expectedReturnDateTime) {
    const expMs = new Date(rec.expectedReturnDateTime).getTime();
    if (Number.isFinite(expMs)) return now.getTime() > expMs;
  }
  const expectedDate = String(
    rec.expectedReturnDate || rec.expectedReturn || rec.toDate || rec.outDate || rec.fromDate || rec.date || ''
  )
    .trim()
    .slice(0, 10);
  const expectedTime = String(rec.expectedReturnTime || '23:59').trim();

  if (expectedDate) {
    const timePart = /^\d{2}:\d{2}$/.test(expectedTime) ? expectedTime : '23:59';
    const targetIso = `${expectedDate}T${timePart}:59+05:30`;
    const todayIso = todayStr();
    const expectedMs = Date.parse(targetIso);
    if (Number.isFinite(expectedMs)) {
      return now.getTime() > expectedMs;
    }
    return todayIso > expectedDate;
  }
  return false;
}

export function isBlockingActiveApplication(rec, now = new Date()) {
  const type = normalizeApplicationType(rec?.type || rec?.movementType);
  const eff = getEffectiveApplicationStatus(rec, now);
  if (type === 'PERMANENT VACATE') {
    return ['PENDING', 'APPROVED', 'COMPLETED'].includes(eff);
  }
  return eff === 'OUT';
}
