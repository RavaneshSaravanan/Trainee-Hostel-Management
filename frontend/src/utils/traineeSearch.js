/**
 * Normalizes phone digits while carefully handling India (+91 / 0) prefixes
 * without mutating stored trainee records.
 */
export function normalizeMobileDigits(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

/**
 * Matches a trainee record by Trainee ID (exact or partial, case-insensitive)
 * or mobile number (exact or partial digits, handling spaces, dashes, and +91/0 prefixes).
 */
export function matchesTraineeIdOrMobile(trainee, rawQuery) {
  const trimmed = String(rawQuery ?? '').trim();
  if (!trimmed) return true;
  if (!trainee || typeof trainee !== 'object') return false;

  const compactLower = trimmed.replace(/\s+/g, '').toLowerCase();
  const trimmedLower = trimmed.toLowerCase();

  // 1. Trainee ID matching (exact & partial, case-insensitive, whitespace-trimmed)
  const idFields = [trainee.traineeId, trainee.hostelId, trainee.qrId];
  for (const field of idFields) {
    const rawVal = String(field ?? '').trim();
    if (!rawVal) continue;
    const rawLower = rawVal.toLowerCase();
    const compactValLower = rawLower.replace(/\s+/g, '');
    if (rawLower.includes(trimmedLower) || compactValLower.includes(compactLower)) {
      return true;
    }
  }

  // 2. Mobile number matching (only when query has no letters, supports string/number, formatting & country code)
  if (!/[a-zA-Z]/.test(trimmed)) {
    const queryDigits = trimmed.replace(/\D/g, '');
    if (queryDigits) {
      let queryLocalDigits = queryDigits;
      if (/^\+?91[\s-]*/.test(trimmed) && queryDigits.startsWith('91') && queryDigits.length > 2) {
        queryLocalDigits = queryDigits.slice(2);
      } else if (queryDigits.length === 11 && queryDigits.startsWith('0')) {
        queryLocalDigits = queryDigits.slice(1);
      }

      const storedRawDigits = String(trainee.mobile ?? '').replace(/\D/g, '');
      const storedLocalDigits = normalizeMobileDigits(trainee.mobile);

      if (storedRawDigits && storedRawDigits.includes(queryDigits)) {
        return true;
      }
      if (storedLocalDigits && queryLocalDigits && storedLocalDigits.includes(queryLocalDigits)) {
        return true;
      }
    }
  }

  return false;
}
