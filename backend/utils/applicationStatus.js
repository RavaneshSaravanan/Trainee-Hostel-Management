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
  if (!rec) return 'PENDING';
  const type = normalizeApplicationType(rec.type);
  const rawStatus = String(rec.status || '').trim().toUpperCase();
  const wf = String(rec.workflowStep || '').trim().toUpperCase();

  if (rawStatus === 'PENDING') return 'PENDING';
  if (rawStatus === 'REJECTED') return 'REJECTED';

  if (type === 'PERMANENT VACATE') {
    if (rawStatus === 'COMPLETED' || wf === 'COMPLETED' || rec.isCompleted) {
      return 'COMPLETED';
    }
    return 'APPROVED';
  }

  if (rawStatus === 'RETURNED' || wf === 'RETURNED' || rec.isCompleted || Boolean(rec.inTime)) {
    return 'RETURNED';
  }

  if (rawStatus === 'APPROVED' && wf === 'APPROVED' && !rec.departedAt) {
    return 'APPROVED';
  }

  // Active outside / on leave (either new OUTSIDE/ON LEAVE/DEPARTED or legacy APPROVED without workflowStep)
  const expectedDate = String(
    rec.expectedReturnDate || rec.expectedReturn || rec.toDate || rec.outDate || rec.fromDate || rec.date || ''
  )
    .trim()
    .slice(0, 10);
  const expectedTime = String(rec.expectedReturnTime || (type === 'OUTING' ? '23:59' : '23:59')).trim();

  if (expectedDate) {
    const timePart = /^\d{2}:\d{2}$/.test(expectedTime) ? expectedTime : '23:59';
    const targetIso = `${expectedDate}T${timePart}:59+05:30`;
    const todayIso = todayStr();
    const expectedMs = Date.parse(targetIso);
    if (Number.isFinite(expectedMs)) {
      if (now.getTime() > expectedMs) return 'OVERDUE';
    } else if (todayIso > expectedDate) {
      return 'OVERDUE';
    }
  }

  return type === 'LEAVE' ? 'ON LEAVE' : 'OUTSIDE';
}

export function isBlockingActiveApplication(rec, now = new Date()) {
  const eff = getEffectiveApplicationStatus(rec, now);
  return ['PENDING', 'APPROVED', 'OUTSIDE', 'ON LEAVE', 'OVERDUE'].includes(eff);
}
