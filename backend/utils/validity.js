/**
 * Centralized Hostel Free-Stay Validity Calculator
 * 
 * Business Rule:
 * Each eligible trainee receives three calendar months of free accommodation from their joining date.
 * Handles month-end rollovers and leap years correctly.
 */

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function todayStr() {
  const tz = process.env.APP_TIMEZONE || 'Asia/Kolkata';
  try {
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) return formatted;
  } catch {
    // Fallback to local clock if timeZone is invalid
  }
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * Normalizes a date value into a valid calendar 'YYYY-MM-DD' string.
 * Supports 'YYYY-MM-DD', ISO date-time strings, 'DD/MM/YYYY', and Date objects.
 */
export function normalizeDateStr(value) {
  if (!value) return '';
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return '';
    return `${value.getUTCFullYear()}-${pad2(value.getUTCMonth() + 1)}-${pad2(value.getUTCDate())}`;
  }
  const raw = String(value).trim();
  if (!raw) return '';

  let y;
  let m;
  let d;
  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})(?:$|T|\s)/.exec(raw);
  if (ymdMatch) {
    y = Number(ymdMatch[1]);
    m = Number(ymdMatch[2]);
    d = Number(ymdMatch[3]);
  } else {
    const dmyMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw);
    if (!dmyMatch) return '';
    d = Number(dmyMatch[1]);
    m = Number(dmyMatch[2]);
    y = Number(dmyMatch[3]);
  }

  if (m < 1 || m > 12 || d < 1 || d > 31) return '';
  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    return '';
  }
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/**
 * Adds exactly 3 calendar months to a 'YYYY-MM-DD' date string.
 * Clamps to the last day of the target month when needed (e.g. Jan 31 -> Apr 30, Nov 30 -> Feb 28/29).
 */
export function addThreeCalendarMonths(dateStr) {
  const clean = normalizeDateStr(dateStr);
  if (!clean) return '';

  const [year, month, day] = clean.split('-').map(Number);
  const targetMonthIndex = (month - 1) + 3; // 0-based month index + 3
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const targetMonth = targetMonthIndex % 12; // 0 to 11

  // Last day of target month in pure UTC (timezone- and DST-independent)
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const targetDay = Math.min(day, daysInTargetMonth);

  return `${targetYear}-${pad2(targetMonth + 1)}-${pad2(targetDay)}`;
}

/**
 * Difference in days between two 'YYYY-MM-DD' dates (d2 - d1)
 */
export function daysBetween(d1, d2) {
  const c1 = normalizeDateStr(d1);
  const c2 = normalizeDateStr(d2);
  if (!c1 || !c2) return 0;
  const t1 = new Date(`${c1}T00:00:00Z`).getTime();
  const t2 = new Date(`${c2}T00:00:00Z`).getTime();
  return Math.round((t2 - t1) / 86400000);
}

/**
 * Computes Trainee Stay Category dynamically from Joining Date (and payment records).
 * Business Rule:
 * - Every trainee receives 3 calendar months of FREE hostel accommodation starting from Joining Date.
 * - While currentDate < 3-month completion date (and no payment record), trainee is 'FREE' (Free Trainee).
 * - Once currentDate >= 3-month completion date (or payment recorded), trainee is automatically 'PAID' (Paid Trainee).
 */
export function computeValidity(joiningDate, paymentStatus = 'FREE', currentDate = todayStr(), paymentHistory = []) {
  const cleanJoining = normalizeDateStr(joiningDate);
  const cleanCurrent = normalizeDateStr(currentDate) || todayStr();
  const expiryDate = cleanJoining ? addThreeCalendarMonths(cleanJoining) : '';
  const hasPaidRecord =
    String(paymentStatus || '').trim().toUpperCase() === 'PAID' ||
    (Array.isArray(paymentHistory) && paymentHistory.length > 0);
  const daysRemaining = expiryDate ? daysBetween(cleanCurrent, expiryDate) : null;
  const completedThreeMonths = Boolean(expiryDate && cleanCurrent >= expiryDate);

  if (hasPaidRecord || completedThreeMonths) {
    return {
      expiryDate,
      status: 'PAID',
      daysRemaining: daysRemaining !== null && daysRemaining > 0 ? daysRemaining : 0,
      isExpired: false,
      isFree: false,
      isPaid: true,
      isExpiringSoon: false,
      isPending: false,
      label: 'Paid Trainee',
    };
  }

  return {
    expiryDate,
    status: 'FREE',
    daysRemaining,
    isExpired: false,
    isFree: true,
    isPaid: false,
    isExpiringSoon: false,
    isPending: false,
    label: 'Free Trainee',
  };
}

/**
 * Centralized Trainee Stay Classifier reusing computeValidity.
 * Single source of truth for Dashboard, Reports, and Exports.
 */
export function classifyTrainee(trainee, currentDate = todayStr()) {
  if (!trainee || typeof trainee !== 'object') {
    return {
      category: 'FREE',
      status: 'FREE',
      validityStatus: 'FREE',
      expiryDate: '',
      daysRemaining: null,
      isFree: true,
      isPaid: false,
      isExpired: false,
      isExpiringSoon: false,
      isPending: false,
      label: 'Free Trainee',
    };
  }

  const val = computeValidity(
    trainee.joiningDate,
    trainee.paymentStatus,
    currentDate,
    trainee.paymentHistory
  );

  return {
    ...val,
    category: val.status, // 'FREE' | 'PAID'
    validityStatus: val.status,
  };
}
