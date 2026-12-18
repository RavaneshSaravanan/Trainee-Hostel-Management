export function isFieldEmpty(val) {
  return val === undefined || val === null || String(val).trim() === '' || String(val).trim() === '—';
}

export const REQUIRED_PROFILE_FIELDS = [
  {
    key: 'name',
    label: 'Name',
    isPresent: (t) => !isFieldEmpty(t?.name),
  },
  {
    key: 'mobile',
    label: 'Mobile Number',
    isPresent: (t) => !isFieldEmpty(t?.mobile),
  },
  {
    key: 'dob',
    label: 'Date of Birth',
    isPresent: (t) => !isFieldEmpty(t?.dob),
  },
  {
    key: 'gender',
    label: 'Gender',
    isPresent: (t) => !isFieldEmpty(t?.gender),
  },
  {
    key: 'qualification',
    label: 'Department / Qualification',
    isPresent: (t) =>
      !isFieldEmpty(t?.qualification) || !isFieldEmpty(t?.designation) || !isFieldEmpty(t?.custom?.department),
  },
  {
    key: 'aadhar',
    label: 'Aadhaar Number',
    isPresent: (t) => !isFieldEmpty(t?.aadhar) || !isFieldEmpty(t?.aadharMasked) || !isFieldEmpty(t?.aadharHash),
  },
  {
    key: 'food',
    label: 'Food Preference',
    isPresent: (t) => !isFieldEmpty(t?.food),
  },
  {
    key: 'address1',
    label: 'Address',
    isPresent: (t) => !isFieldEmpty(t?.address1),
  },
  {
    key: 'state',
    label: 'State',
    isPresent: (t) => !isFieldEmpty(t?.state),
  },
  {
    key: 'guardianName',
    label: 'Guardian Name',
    isPresent: (t) => !isFieldEmpty(t?.guardianName),
  },
  {
    key: 'guardianContact',
    label: 'Emergency Contact',
    isPresent: (t) => !isFieldEmpty(t?.guardianContact) || !isFieldEmpty(t?.emergencyContact),
  },
  {
    key: 'photo',
    label: 'Photo',
    isPresent: (t) => !isFieldEmpty(t?.photo) || !isFieldEmpty(t?.photoDriveId) || !isFieldEmpty(t?.photoDriveUrl),
  },
];

export function computeMissingProfileDetails(trainee, customFields = []) {
  const missing = REQUIRED_PROFILE_FIELDS.filter((f) => !f.isPresent(trainee)).map((f) => f.label);
  const requiredCustom = Array.isArray(customFields) ? customFields.filter((f) => f && f.required) : [];
  for (const cf of requiredCustom) {
    if (isFieldEmpty((trainee?.custom || {})[cf.id])) {
      missing.push(cf.label || cf.id);
    }
  }
  return missing;
}

export function computeProfileCompletion(trainee, customFields = []) {
  const requiredCustom = Array.isArray(customFields) ? customFields.filter((f) => f && f.required) : [];
  const totalRequiredFields = REQUIRED_PROFILE_FIELDS.length + requiredCustom.length;
  const missingFields = computeMissingProfileDetails(trainee, requiredCustom);
  const pendingFieldsCount = missingFields.length;
  const completedFields = Math.max(0, totalRequiredFields - pendingFieldsCount);
  const completionPercentage =
    totalRequiredFields > 0 ? Math.round((completedFields / totalRequiredFields) * 100) : 100;
  const hasRoom = !isFieldEmpty(trainee?.roomNo);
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
