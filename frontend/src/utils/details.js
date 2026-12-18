// "Are all of this trainee's details filled?"  Green = complete, red = pending.
// Edit REQUIRED to change which fields must be filled. Required custom fields are checked too.
const empty = (v) => v === undefined || v === null || String(v).trim() === '' || String(v).trim() === '—';

export const REQUIRED = [
  ['name', 'Name', (t) => !empty(t?.name)],
  ['mobile', 'Mobile Number', (t) => !empty(t?.mobile)],
  ['dob', 'Date of Birth', (t) => !empty(t?.dob)],
  ['gender', 'Gender', (t) => !empty(t?.gender)],
  [
    'qualification',
    'Department / Qualification',
    (t) => !empty(t?.qualification) || !empty(t?.designation) || !empty(t?.custom?.department),
  ],
  [
    'aadhar',
    'Aadhaar Number',
    (t) => !empty(t?.aadhar) || !empty(t?.aadharMasked) || !empty(t?.aadharHash),
  ],
  ['food', 'Food Preference', (t) => !empty(t?.food)],
  ['address1', 'Address', (t) => !empty(t?.address1)],
  ['state', 'State', (t) => !empty(t?.state)],
  ['guardianName', 'Guardian Name', (t) => !empty(t?.guardianName)],
  [
    'guardianContact',
    'Emergency Contact',
    (t) => !empty(t?.guardianContact) || !empty(t?.emergencyContact),
  ],
  [
    'photo',
    'Photo',
    (t) => !empty(t?.photo) || !empty(t?.photoDriveId) || !empty(t?.photoDriveUrl),
  ],
];

export function missingDetails(t, customFields = []) {
  const out = REQUIRED.filter(([k, , check]) => (check ? !check(t) : empty(t?.[k]))).map(([, l]) => l);
  (Array.isArray(customFields) ? customFields : [])
    .filter((f) => f && f.required && empty((t?.custom || {})[f.id]))
    .forEach((f) => out.push(f.label));
  return out;
}

export const isComplete = (t, cf) => missingDetails(t, cf).length === 0;

export function computeProfileCompletion(t, customFields = []) {
  const reqCustom = (Array.isArray(customFields) ? customFields : []).filter((f) => f && f.required);
  const totalRequiredFields = REQUIRED.length + reqCustom.length;
  const missingFields = missingDetails(t, reqCustom);
  const pendingFieldsCount = missingFields.length;
  const completedFields = Math.max(0, totalRequiredFields - pendingFieldsCount);
  const completionPercentage =
    totalRequiredFields > 0 ? Math.round((completedFields / totalRequiredFields) * 100) : 100;
  const hasRoom = !empty(t?.roomNo);
  const profileStatus =
    pendingFieldsCount > 0 ? 'Incomplete' : hasRoom ? 'Complete' : 'Pending Room';

  return {
    totalRequiredFields,
    completedFields,
    pendingFieldsCount,
    missingFields,
    completionPercentage,
    hasRoom,
    profileStatus,
    isProfileIncomplete: pendingFieldsCount > 0,
  };
}
