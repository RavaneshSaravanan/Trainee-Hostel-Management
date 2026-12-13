import { addThreeCalendarMonths, normalizeDateStr } from './validity.js';

export const ATT_CODES = ['A', 'B', 'C', 'G', '12HRS', 'WO', 'L', 'OUTING'];
export const ROOM_HOLDING_STATUSES = ['ACTIVE', 'ON LEAVE', 'OUTING', 'TEMPORARY VACATE'];

export const daysDiff = (a, b) =>
  Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);

export const addDays = (s, n) => {
  const d = new Date(s + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const fmtDate = (d) => {
  if (!d) return '—';
  if (typeof d === 'string' && /^\d{2}\/\d{2}\/\d{4}$/.test(d)) return d;
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d)) {
    const [y, m, day] = d.slice(0, 10).split('-');
    return `${day}/${m}/${y}`;
  }
  const dateObj = new Date(d);
  if (isNaN(dateObj.getTime())) return String(d);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(dateObj.getDate())}/${pad(dateObj.getMonth() + 1)}/${dateObj.getFullYear()}`;
};

const overlapDays = (recFrom, recTo, from, to) => {
  const start = recFrom > from ? recFrom : from;
  const end = recTo && recTo < to ? recTo : to;
  const d = daysDiff(start, end) + 1;
  return d > 0 ? d : 0;
};

export function computeSummary(db, traineeId, from, to) {
  const trainee = (db.trainees || []).find((t) => t.traineeId === traineeId);
  const att = (db.attendance || []).filter((a) => a.traineeId === traineeId && a.date >= from && a.date <= to);
  const count = (code) => att.filter((a) => a.status === code).length;
  const A = count('A'), B = count('B'), C = count('C'), G = count('G'), H12 = count('12HRS');
  const WO = count('WO'), L = count('L'), OUT = count('OUTING');

  const workingDays = A + B + C + G + H12;
  const livingDays = workingDays + WO + L + OUT;

  let tempVacateDays = 0;
  let permVacateDays = 0;
  (db.outingVacate || [])
    .filter(
      (o) =>
        o.traineeId === traineeId &&
        ['LEAVE', 'TEMPORARY VACATE', 'PERMANENT VACATE'].includes(o.type) &&
        !['PENDING', 'REJECTED'].includes(String(o.status || '').toUpperCase())
    )
    .forEach((o) => {
      const start = o.actualVacateDate || o.requestedVacateDate || o.fromDate || o.outDate || o.date;
      const end = o.type === 'PERMANENT VACATE' ? to : (o.inDate || o.expectedReturnDate || o.expectedReturn || to);
      const days = start ? overlapDays(start, end, from, to) : 0;
      if (o.type === 'LEAVE' || o.type === 'TEMPORARY VACATE') tempVacateDays += days;
      else permVacateDays += days;
    });

  // Free vs Paid Living Days calculation (3 calendar months free period rule)
  const joiningDate = normalizeDateStr(trainee?.joiningDate);
  const expiryDate = joiningDate ? addThreeCalendarMonths(joiningDate) : '';

  let freeLivingDays = 0;
  let paidLivingDays = 0;

  if (livingDays > 0) {
    if (!joiningDate || !expiryDate || expiryDate > to) {
      freeLivingDays = livingDays;
      paidLivingDays = 0;
    } else if (expiryDate <= from) {
      freeLivingDays = 0;
      paidLivingDays = livingDays;
    } else {
      // Completes 3 months partway through period
      let freeCount = 0;
      let paidCount = 0;
      for (const a of att) {
        if (['A', 'B', 'C', 'G', '12HRS', 'WO', 'L', 'OUTING'].includes(a.status)) {
          if (a.date < expiryDate) freeCount++;
          else paidCount++;
        }
      }
      if (freeCount + paidCount === livingDays) {
        freeLivingDays = freeCount;
        paidLivingDays = paidCount;
      } else {
        const totalSpan = daysDiff(from, to) + 1;
        const freeSpan = Math.max(0, daysDiff(from, expiryDate));
        const freeRatio = Math.min(1, Math.max(0, freeSpan / totalSpan));
        freeLivingDays = Math.round(livingDays * freeRatio);
        paidLivingDays = livingDays - freeLivingDays;
      }
    }
  }

  const isConfirmedPaid =
    String(trainee?.paymentStatus || '').trim().toUpperCase() === 'PAID' ||
    (Array.isArray(trainee?.paymentHistory) && trainee.paymentHistory.length > 0);

  return {
    A, B, C, G, H12, WO, L, OUT,
    workingDays, livingDays,
    tempVacateDays, permVacateDays,
    vacatedDays: tempVacateDays + permVacateDays,
    freeLivingDays,
    paidLivingDays,
    totalLivingDays: livingDays,
    isFreeTrainee: freeLivingDays > 0,
    isPaidTrainee: paidLivingDays > 0 || isConfirmedPaid,
  };
}

export const occupantsOf = (db, hostel, roomNo) =>
  (db.trainees || []).filter(
    (t) => t.hostel === hostel && t.roomNo === roomNo && ROOM_HOLDING_STATUSES.includes(t.hostelStatus)
  );

export function dayCounts(db, date) {
  const marked = Object.fromEntries(ATT_CODES.map((c) => [c, 0]));
  (db.attendance || []).forEach((a) => {
    if (a.date === date && marked[a.status] !== undefined) marked[a.status]++;
  });
  const manual = ((db.dailySummary || {})[date] || {}).manual || {};
  const final = {};
  ATT_CODES.forEach((c) => {
    const m = manual[c];
    final[c] = m !== undefined && m !== '' && m !== null ? Number(m) : marked[c];
  });
  return { marked, manual, final, total: Object.values(final).reduce((a, b) => a + b, 0) };
}
