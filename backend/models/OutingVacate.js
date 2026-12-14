import mongoose from 'mongoose';

const statusHistoryEntrySchema = new mongoose.Schema(
  {
    status: { type: String, default: '' },
    action: { type: String, default: '' },
    remarks: { type: String, default: '' },
    updatedBy: { type: String, default: '' },
    updatedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const outingVacateSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    traineeId: { type: String, default: '', index: true },
    qrId: { type: String, default: '', index: true },
    traineeName: { type: String, default: '' },
    hostel: { type: String, default: '' },
    roomNo: { type: String, default: '' },
    mobile: { type: String, default: '' },
    department: { type: String, default: '' },
    type: { type: String, default: 'OUTING', index: true }, // OUTING | LEAVE | TEMPORARY VACATE (legacy) | PERMANENT VACATE
    movementType: { type: String, default: '', index: true }, // OUTING | LEAVE
    leaveType: { type: String, default: '' },
    purpose: { type: String, default: '' },
    reason: { type: String, default: '' },
    destination: { type: String, default: '' },
    forwardingAddress: { type: String, default: '' },
    contactNumber: { type: String, default: '' },
    applicationDate: { type: String, default: '' },
    outDate: { type: String, default: '' },
    outTime: { type: String, default: '' },
    outDateTime: { type: Date, default: null, index: true },
    expectedReturnDate: { type: String, default: '' },
    expectedReturnTime: { type: String, default: '' },
    expectedReturnDateTime: { type: Date, default: null },
    requestedVacateDate: { type: String, default: '' },
    actualVacateDate: { type: String, default: '' },
    inDate: { type: String, default: '' },
    inTime: { type: String, default: '' },
    inDateTime: { type: Date, default: null },
    duration: { type: String, default: '' },
    isCompleted: { type: Boolean, default: false, index: true },
    date: { type: String, default: '' },
    fromDate: { type: String, default: '' },
    expectedReturn: { type: String, default: '' },
    status: { type: String, default: 'OUT', index: true }, // OUT | IN | (legacy: PENDING | APPROVED | REJECTED | OUTSIDE | ON LEAVE | RETURNED | COMPLETED)
    workflowStep: { type: String, default: '' }, // OUT | IN | (legacy: PENDING | APPROVED | REJECTED | DEPARTED | RETURNED | COMPLETED)
    activeOutLockKey: { type: String }, // "<traineeMongoId>:<OUTING|LEAVE>" while active OUT; unset on IN to enforce DB-level uniqueness of active OUT
    remarks: { type: String, default: '' },
    returnRemarks: { type: String, default: '' },
    rejectionReason: { type: String, default: '' },
    approvedBy: { type: String, default: '' },
    approvedAt: { type: Date, default: null },
    rejectedBy: { type: String, default: '' },
    rejectedAt: { type: Date, default: null },
    departedBy: { type: String, default: '' },
    departedAt: { type: Date, default: null },
    returnedBy: { type: String, default: '' },
    returnedAt: { type: Date, default: null },
    finalizedBy: { type: String, default: '' },
    finalizedAt: { type: Date, default: null },
    statusHistory: { type: [statusHistoryEntrySchema], default: [] },
    submissionSource: { type: String, default: 'ADMIN' },
    recordedBy: { type: String, default: '' },
    closedBy: { type: String, default: '' },
  },
  { timestamps: true }
);

outingVacateSchema.index({ type: 1, status: 1 });
outingVacateSchema.index({ movementType: 1, status: 1 });
outingVacateSchema.index({ traineeId: 1, type: 1 });
outingVacateSchema.index({ outDate: -1 });
outingVacateSchema.index(
  { activeOutLockKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      activeOutLockKey: { $type: 'string', $gt: '' },
    },
  }
);

export const OutingVacate = mongoose.model('OutingVacate', outingVacateSchema);
