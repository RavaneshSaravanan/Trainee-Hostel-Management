export const SHIFTS = ['A', 'B', 'C', 'G', '12HRS', 'WO', 'L'];

export const SHIFT_OPTIONS = [
  { id: 'A', label: 'A Shift', short: 'A' },
  { id: 'B', label: 'B Shift', short: 'B' },
  { id: 'C', label: 'C Shift', short: 'C' },
  { id: 'G', label: 'G Shift', short: 'G' },
  { id: '12HRS', label: '12HRS Shift', short: '12HRS' },
  { id: 'WO', label: 'Week Off', short: 'Week Off' },
  { id: 'L', label: 'Leave', short: 'Leave' },
];

export const ATT_CODES = ['A', 'B', 'C', 'G', '12HRS', 'WO', 'L', 'OUTING'];

export const ATT_LABELS = {
  A: 'A Shift',
  B: 'B Shift',
  C: 'C Shift',
  G: 'General',
  '12HRS': '12 Hrs Shift',
  WO: 'Week Off',
  L: 'Leave',
  OUTING: 'Outing',
};

export const QUALIFICATIONS = ['ITI', 'Diploma', 'B.Tech', 'B.Sc', 'B.Com', 'Polytechnic'];

export const INDIAN_STATES = [
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
];

export const INDIAN_UNION_TERRITORIES = [
  'Andaman and Nicobar Islands',
  'Chandigarh',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi',
  'Jammu and Kashmir',
  'Ladakh',
  'Lakshadweep',
  'Puducherry',
];

export const INDIAN_STATES_AND_UTS = [...INDIAN_STATES, ...INDIAN_UNION_TERRITORIES];

export const COMPLAINT_CATEGORIES = [
  'Electrical',
  'Plumbing & Water',
  'Housekeeping & Cleanliness',
  'Mess / Food Quality',
  'Room & Furniture',
  'Wi-Fi / Network',
  'Security / Discipline',
  'Medical / Emergency',
  'Other',
];

export const COMPLAINT_STATUSES = ['OPEN', 'IN PROGRESS', 'RESOLVED', 'CLOSED'];

export const HOSTEL_STATUSES = [
  'PENDING REVIEW',
  'ACTIVE',
  'ON LEAVE',
  'OUTING',
  'TEMPORARY VACATE',
  'PERMANENT VACATE',
  'RESIGNED',
  'INACTIVE',
];

// Statuses in which a trainee still occupies a bed/room.
export const ROOM_HOLDING_STATUSES = ['ACTIVE', 'ON LEAVE', 'OUTING', 'TEMPORARY VACATE'];

export const STATUS_COLOR = {
  'PENDING REVIEW': 'gray',
  PENDING: 'amber',
  ACTIVE: 'green',
  'ON LEAVE': 'amber',
  OUTING: 'blue',
  OUT: 'amber',
  IN: 'green',
  OUTSIDE: 'blue',
  DEPARTED: 'amber',
  RETURNED: 'green',
  COMPLETED: 'green',
  OVERDUE: 'red',
  'TEMPORARY VACATE': 'orange',
  'PERMANENT VACATE': 'red',
  RESIGNED: 'red',
  INACTIVE: 'gray',
  OPEN: 'amber',
  'IN PROGRESS': 'blue',
  RESOLVED: 'green',
  CLOSED: 'gray',
  APPROVED: 'green',
  REJECTED: 'red',
  SUBMITTED: 'gray',
  COMPLETE: 'green',
  'DETAILS PENDING': 'red',
  REMARK: 'blue',
  COMPLAINT: 'orange',
  PRESENT: 'green',
  'WEEK OFF': 'blue',
  LEAVE: 'amber',
  WO: 'blue',
  L: 'amber',
  'ALREADY SCANNED': 'orange',
  FREE: 'purple',
  'FREE STAY': 'purple',
  'Free Trainee': 'purple',
  PAID: 'green',
  'PAID STAY': 'green',
  'Paid Trainee': 'green',
  EXPIRING_SOON: 'amber',
  'Free Stay (Expiring Soon)': 'amber',
  EXPIRED_DUE: 'red',
  'Expired Free Stay (Payment Due)': 'red',
  PENDING_DETAILS: 'gray',
  'Details Pending': 'gray',
};
