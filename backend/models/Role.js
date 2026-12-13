import mongoose from 'mongoose';

const traineePermissionsSchema = new mongoose.Schema(
  {
    all: { type: Boolean, default: true },
    incomplete: { type: Boolean, default: true },
    pending: { type: Boolean, default: true },
    rooms: { type: Boolean, default: true },
  },
  { _id: false }
);

const roleSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true },
    system: { type: Boolean, default: false },
    pages: [{ type: String }],
    traineePermissions: {
      type: traineePermissionsSchema,
      default: () => ({ all: true, incomplete: true, pending: true, rooms: true }),
    },
  },
  { timestamps: true }
);

export const Role = mongoose.model('Role', roleSchema);
