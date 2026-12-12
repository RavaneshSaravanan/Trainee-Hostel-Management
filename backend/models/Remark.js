import mongoose from 'mongoose';

const remarkSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    complaintId: { type: String, default: '', index: true },
    traineeId: { type: String, required: true, index: true },
    qrId: { type: String, default: '' },
    traineeName: { type: String, default: '' },
    hostel: { type: String, default: '' },
    roomNo: { type: String, default: '' },
    date: { type: String, default: '' },
    type: { type: String, default: 'REMARK' },
    category: { type: String, default: '' },
    text: { type: String, default: '' },
    description: { type: String, default: '' },
    attachment: { type: String, default: '' },
    attachmentName: { type: String, default: '' },
    actionTaken: { type: String, default: '' },
    resolutionRemarks: { type: String, default: '' },
    status: { type: String, default: 'OPEN' },
    reportedBy: { type: String, default: '' },
    submissionSource: { type: String, default: 'ADMIN' },
    history: {
      type: [
        {
          status: String,
          remarks: String,
          updatedBy: String,
          updatedAt: Date,
        },
      ],
      default: () => [],
    },
  },
  { timestamps: true }
);

export const Remark = mongoose.model('Remark', remarkSchema);
