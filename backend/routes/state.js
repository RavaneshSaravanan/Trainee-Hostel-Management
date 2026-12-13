import express from 'express';
import mongoose from 'mongoose';
import { auth, requireSuper, requireTraineePermission } from '../middleware/auth.js';
import { isDbConnectivityError } from '../config/db.js';
import { Hostel } from '../models/Hostel.js';
import { Trainee } from '../models/Trainee.js';
import { Attendance } from '../models/Attendance.js';
import { Leave } from '../models/Leave.js';
import { OutingVacate } from '../models/OutingVacate.js';
import { Resignation } from '../models/Resignation.js';
import { Remark } from '../models/Remark.js';
import { RoomHistory } from '../models/RoomHistory.js';
import { DailySummary } from '../models/DailySummary.js';
import { Config } from '../models/Config.js';
import { Role } from '../models/Role.js';
import { User } from '../models/User.js';
import { getRev, bumpRev } from '../models/Meta.js';
import { DEFAULT_CONFIG, DEFAULT_ROLES, SUPER_ROLE, withDefaults, normalizeRole } from '../defaults.js';
import { addThreeCalendarMonths, classifyTrainee } from '../utils/validity.js';
import { fmtDate } from '../utils/dates.js';
import { sendTraineeWelcomeEmail, sendTraineeIdCardEmail } from '../services/emailService.js';
import { validateCapacityReduction } from '../services/roomService.js';

const router = express.Router();

function sanitizeForSet(obj) {
  if (!obj || typeof obj !== 'object') return {};
  const { _id, __v, createdAt, updatedAt, ...clean } = obj;
  return clean;
}

const isPhotoProxyUrl = (val) =>
  typeof val === 'string' &&
  /^(\/|https?:\/\/[^/]+\/)api\/(public\/photo|trainees\/[^/]+\/photo)\//i.test(val.trim());

async function fetchStateTrainees(maxTimeMS = 25000) {
  const rawTrainees = await Trainee.aggregate([
    {
      $project: {
        _id: 0,
        __v: 0,
        aadharEncrypted: 0,
        aadharHash: 0,
        passwordHash: 0,
      },
    },
    {
      $addFields: {
        photo: {
          $cond: [
            {
              $or: [
                { $gt: [{ $strLenBytes: { $ifNull: ['$photo', ''] } }, 0] },
                { $gt: [{ $strLenBytes: { $ifNull: ['$photoDriveId', ''] } }, 0] },
                { $gt: [{ $strLenBytes: { $ifNull: ['$photoDriveUrl', ''] } }, 0] },
              ],
            },
            '__STORED__',
            '',
          ],
        },
      },
    },
  ]).option({ maxTimeMS });

  return rawTrainees.map((t) => {
    const idForPhoto = t.traineeId || t.qrId || t.hostelId || '';
    return {
      ...t,
      photo:
        t.photo === '__STORED__' && idForPhoto
          ? `/api/public/photo/${encodeURIComponent(idForPhoto)}`
          : '',
    };
  });
}

function valuesEqual(a, b) {
  if (a === b) return true;
  if (a instanceof Date) a = a.toISOString();
  if (b instanceof Date) b = b.toISOString();
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!valuesEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a).filter((k) => a[k] !== undefined);
  const keysB = Object.keys(b).filter((k) => b[k] !== undefined);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, k) || !valuesEqual(a[k], b[k])) {
      return false;
    }
  }
  return true;
}

function recordMatchesExisting(existingDoc, incomingData) {
  if (!existingDoc) return false;
  for (const k of Object.keys(incomingData)) {
    const incomingVal = incomingData[k];
    if (incomingVal === undefined) continue;
    if (!valuesEqual(existingDoc[k], incomingVal)) return false;
  }
  return true;
}

export async function buildStateForUser(user) {
  const rev = await getRev();

  const [
    hostels,
    trainees,
    attendance,
    leaves,
    outingVacate,
    resignations,
    remarks,
    roomHistory,
    dailySummaries,
    configDoc,
    roleDocs,
  ] = await Promise.all([
    Hostel.find({}, { _id: 0, __v: 0 }).maxTimeMS(15000).lean(),
    fetchStateTrainees(25000),
    Attendance.find({}, { _id: 0, __v: 0 }).maxTimeMS(15000).lean(),
    Leave.find({}, { _id: 0, __v: 0 }).maxTimeMS(15000).lean(),
    OutingVacate.find({}, { _id: 0, __v: 0 }).maxTimeMS(15000).lean(),
    Resignation.find({}, { _id: 0, __v: 0 }).maxTimeMS(15000).lean(),
    Remark.find({}, { _id: 0, __v: 0 }).maxTimeMS(15000).lean(),
    RoomHistory.find({}, { _id: 0, __v: 0 }).maxTimeMS(15000).lean(),
    DailySummary.find({}, { _id: 0, __v: 0 }).maxTimeMS(15000).lean(),
    Config.findOne({ key: 'main' }, { _id: 0, __v: 0, key: 0 }).maxTimeMS(15000).lean(),
    Role.find({}, { _id: 0, __v: 0 }).maxTimeMS(15000).lean(),
  ]);

  const dailySummary = {};
  for (const ds of dailySummaries) {
    if (ds && ds.date) {
      dailySummary[ds.date] = ds;
    }
  }

  let roles = roleDocs;
  if (!roles || roles.length === 0) {
    roles = DEFAULT_ROLES;
  } else if (!roles.some((r) => r.id === SUPER_ROLE)) {
    roles = [DEFAULT_ROLES[0], ...roles];
  }
  roles = roles.map(normalizeRole);

  const isSuper = user && user.roleId === SUPER_ROLE;
  let users = [];
  if (isSuper) {
    const userDocs = await User.find({}, { passwordHash: 0, _id: 0, __v: 0 }).lean();
    users = userDocs.map((u) => ({
      id: u.id,
      name: u.name,
      username: u.username,
      email: u.email || '',
      mobile: u.mobile || '',
      roleId: u.roleId,
      active: u.active,
    }));
  }

  return {
    rev,
    db: {
      hostels,
      trainees,
      attendance,
      leaves,
      outingVacate,
      resignations,
      remarks,
      roomHistory,
      dailySummary,
    },
    config: withDefaults(configDoc || DEFAULT_CONFIG),
    roles,
    users,
  };
}

// GET /api/rev (Revision polling + safe reviews summary)
router.get(['/rev', '/reviews/summary'], async (req, res) => {
  try {
    const rev = await getRev();
    let count = 0;
    let reviews = [];
    try {
      reviews = await Trainee.find({
        $or: [
          { approvalStatus: 'PENDING_APPROVAL' },
          { hostelStatus: 'PENDING REVIEW' },
          { hostelStatus: 'PENDING APPROVAL' },
        ],
      })
        .select('traineeId name email mobile hostel roomNo approvalStatus hostelStatus createdAt')
        .lean();
      count = reviews.length;
    } catch {
      // Gracefully ignore query if Trainee collection is momentarily busy
    }

    return res.json({
      ok: true,
      rev: typeof rev === 'number' ? rev : 1,
      reviews: reviews || [],
      count: count || 0,
    });
  } catch (err) {
    // Never fail rev polling: return safe default revision 1
    return res.json({ ok: true, rev: 1, reviews: [], count: 0 });
  }
});

// GET /api/state (auth)
router.get('/state', auth, async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({
        error: 'Database service temporarily unavailable. Please retry shortly.',
        code: 'DATABASE_UNAVAILABLE',
        retryable: true,
      });
    }
    const state = await buildStateForUser(req.user);
    return res.json(state);
  } catch (err) {
    if (isDbConnectivityError(err) || mongoose.connection.readyState !== 1) {
      return res.status(503).json({
        error: 'Database service timed out or is temporarily unavailable. Please retry shortly.',
        code: 'DATABASE_UNAVAILABLE',
        retryable: true,
      });
    }
    return res.status(500).json({ error: err.message });
  }
});

// GET /api/trainees/export (auth: downloads all genuine MongoDB trainee records)
router.get('/trainees/export', auth, requireTraineePermission('all'), async (req, res) => {
  try {
    const trainees = await Trainee.find({}).sort({ createdAt: -1 }).lean();

    const headers = [
      'Trainee ID',
      'Full Name',
      'Phone Number',
      'Email',
      'Date of Birth',
      'Gender',
      'Qualification',
      'Food Preference',
      'Address',
      'State',
      'Guardian Name',
      'Guardian Contact',
      'Joining Date',
      'Free Stay Expiry Date',
      'Employment Status',
      'Hostel Status',
      'Approval Status',
      'Hostel Name',
      'Room Number',
      'QR ID',
      'Payment Status',
      'Approved By',
      'Submission Date',
    ];

    const rows = trainees.map((t) => {
      const classification = classifyTrainee(t);
      return [
        t.traineeId || '',
        t.name || '',
        t.mobile || '',
        t.email || '',
        fmtDate(t.dob),
        t.gender || '',
        t.qualification || '',
        t.food || '',
        t.address1 || '',
        t.state || '',
        t.guardianName || '',
        t.guardianContact || '',
        fmtDate(t.joiningDate),
        fmtDate(classification.expiryDate || t.freeStayExpiryDate),
        t.employmentStatus || '',
        t.hostelStatus || '',
        t.approvalStatus || '',
        t.hostel || '',
        t.roomNo || '',
        t.qrId || '',
        classification.status,
        t.approvedBy || '',
        fmtDate(t.submissionDate),
      ];
    });

    const format = req.query.format || 'json';
    if (format === 'csv') {
      const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
      const csv = [headers, ...rows].map((r) => r.map(q).join(',')).join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="all-trainees-${new Date().toISOString().slice(0, 10)}.csv"`
      );
      return res.send(csv);
    }

    return res.json({
      ok: true,
      headers,
      rows,
      count: trainees.length,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// DELETE /api/hostels/:hostelId (Super Admin only: safe deletion with active occupancy check)
router.delete('/hostels/:hostelId', auth, requireSuper, async (req, res) => {
  try {
    const rawId = req.params.hostelId || '';
    const cleanId = String(rawId).trim();

    const hostel = await Hostel.findOne({
      $or: [{ id: cleanId }, { name: cleanId }],
    });

    if (!hostel) {
      return res.status(404).json({ error: `Hostel "${cleanId}" not found.` });
    }

    // Check if any active trainees are assigned to this hostel
    const activeOccupants = await Trainee.find({
      $or: [{ hostel: hostel.name }, { hostelId: hostel.id }],
      hostelStatus: { $in: ['ACTIVE', 'ON LEAVE', 'OUTING', 'TEMPORARY VACATE'] },
      roomNo: { $exists: true, $ne: '' },
    }).lean();

    if (activeOccupants.length > 0) {
      const sampleNames = activeOccupants
        .slice(0, 5)
        .map((t) => `${t.name} (Room ${t.roomNo})`)
        .join(', ');
      return res.status(400).json({
        error: `Cannot delete hostel "${hostel.name}". There are ${activeOccupants.length} active trainee(s) currently residing here: ${sampleNames}${activeOccupants.length > 5 ? '...' : ''}. Please reassign them to another hostel before deleting.`,
        activeCount: activeOccupants.length,
      });
    }

    // Delete hostel record from MongoDB
    await Hostel.deleteOne({ id: hostel.id });
    await bumpRev();

    return res.json({
      ok: true,
      message: `Hostel "${hostel.name}" was successfully deleted.`,
      hostelId: hostel.id,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// DELETE /api/hostels/:hostelId/rooms/:roomNo (Super Admin only: safe room deletion with active occupancy check)
router.delete('/hostels/:hostelId/rooms/:roomNo', auth, requireSuper, async (req, res) => {
  try {
    const rawHostelId = req.params.hostelId || '';
    const rawRoomNo = req.params.roomNo || '';
    const cleanHostelId = String(rawHostelId).trim();
    const cleanRoomNo = String(rawRoomNo).trim();

    const hostel = await Hostel.findOne({
      $or: [{ id: cleanHostelId }, { name: cleanHostelId }],
    });

    if (!hostel) {
      return res.status(404).json({ error: `Hostel "${cleanHostelId}" not found.` });
    }

    const roomExists = (hostel.rooms || []).some((r) => String(r.no) === cleanRoomNo);
    if (!roomExists) {
      return res.status(404).json({ error: `Room "${cleanRoomNo}" not found in hostel "${hostel.name}".` });
    }

    // Check if any active trainees are assigned to this room
    const activeOccupants = await Trainee.find({
      $or: [{ hostel: hostel.name }, { hostelId: hostel.id }],
      roomNo: cleanRoomNo,
      hostelStatus: { $in: ['ACTIVE', 'ON LEAVE', 'OUTING', 'TEMPORARY VACATE'] },
    }).lean();

    if (activeOccupants.length > 0) {
      const sampleNames = activeOccupants
        .slice(0, 5)
        .map((t) => `${t.name} (${t.traineeId || t.qrId})`)
        .join(', ');
      return res.status(400).json({
        error: `Cannot delete Room "${cleanRoomNo}". There are ${activeOccupants.length} active trainee(s) currently residing here: ${sampleNames}${activeOccupants.length > 5 ? '...' : ''}. Please reassign them to another room before deleting.`,
        activeCount: activeOccupants.length,
      });
    }

    // Atomically pull room from hostel.rooms array
    await Hostel.updateOne({ _id: hostel._id }, { $pull: { rooms: { no: cleanRoomNo } } });
    await bumpRev();

    return res.json({
      ok: true,
      message: `Room "${cleanRoomNo}" in hostel "${hostel.name}" was successfully deleted.`,
      hostelId: hostel.id,
      roomNo: cleanRoomNo,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// PUT /api/state (auth)
router.put('/state', auth, async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({
        error: 'Database service temporarily unavailable. Changes could not be saved yet.',
        code: 'DATABASE_UNAVAILABLE',
        retryable: true,
      });
    }

    const { db, config, roles } = req.body || {};
    const isSuper = req.user.roleId === SUPER_ROLE;

    // Fetch current snapshot once so unchanged documents (e.g. 500+ trainees with photos) are not needlessly rewritten
    const [
      existingHostels,
      existingTrainees,
      existingAttendance,
      existingLeaves,
      existingOutingVacate,
      existingResignations,
      existingRemarks,
      existingRoomHistory,
      existingDailySummaries,
      existingConfigDoc,
      existingRoleDocs,
    ] = await Promise.all([
      Hostel.find({}, { _id: 0, __v: 0 }).maxTimeMS(15000).lean(),
      fetchStateTrainees(25000),
      Attendance.find({}, { _id: 0, __v: 0 }).maxTimeMS(15000).lean(),
      Leave.find({}, { _id: 0, __v: 0 }).maxTimeMS(15000).lean(),
      OutingVacate.find({}, { _id: 0, __v: 0 }).maxTimeMS(15000).lean(),
      Resignation.find({}, { _id: 0, __v: 0 }).maxTimeMS(15000).lean(),
      Remark.find({}, { _id: 0, __v: 0 }).maxTimeMS(15000).lean(),
      RoomHistory.find({}, { _id: 0, __v: 0 }).maxTimeMS(15000).lean(),
      DailySummary.find({}, { _id: 0, __v: 0 }).maxTimeMS(15000).lean(),
      isSuper && config ? Config.findOne({ key: 'main' }, { _id: 0, __v: 0, key: 0 }).maxTimeMS(10000).lean() : Promise.resolve(null),
      isSuper && Array.isArray(roles) ? Role.find({}, { _id: 0, __v: 0 }).maxTimeMS(10000).lean() : Promise.resolve(null),
    ]);

    let anyWrite = false;
    const wrote = {
      hostels: false,
      trainees: false,
      attendance: false,
      leaves: false,
      outingVacate: false,
      resignations: false,
      remarks: false,
      roomHistory: false,
      dailySummary: false,
      config: false,
      roles: false,
    };

    if (db && typeof db === 'object') {
      if (Array.isArray(db.hostels) && db.hostels.length > 0) {
        const byId = new Map(existingHostels.map((h) => [h.id, h]));
        const hostelOps = [];
        for (const h of db.hostels) {
          if (!h || !h.id) continue;
          const data = sanitizeForSet(h);
          if (!recordMatchesExisting(byId.get(h.id), data)) {
            if (Array.isArray(h.rooms)) {
              for (const r of h.rooms) {
                if (r && r.no && r.capacity !== undefined && typeof validateCapacityReduction === 'function') {
                  await validateCapacityReduction(h.id || h.name, r.no, r.capacity);
                }
              }
            }
            hostelOps.push({
              updateOne: {
                filter: { id: h.id },
                update: { $set: data },
                upsert: true,
              },
            });
          }
        }
        if (hostelOps.length > 0) {
          await Hostel.bulkWrite(hostelOps, { ordered: false });
          wrote.hostels = true;
          anyWrite = true;
        }
      }

      if (Array.isArray(db.trainees) && db.trainees.length > 0) {
        const byTraineeId = new Map();
        const byQrId = new Map();
        for (const ex of existingTrainees) {
          if (ex.traineeId) byTraineeId.set(ex.traineeId, ex);
          if (ex.qrId) byQrId.set(ex.qrId, ex);
        }

        const traineeOps = [];
        for (const t of db.trainees) {
          if (!t || (!t.traineeId && !t.qrId)) continue;
          const data = sanitizeForSet(t);
          // Preserve stored MongoDB/Drive photo when state payload carries generated photo proxy URL
          if (isPhotoProxyUrl(data.photo)) {
            delete data.photo;
          }
          if (data.joiningDate && !data.freeStayExpiryDate) {
            data.freeStayExpiryDate = addThreeCalendarMonths(data.joiningDate);
          }
          const existing = (t.traineeId && byTraineeId.get(t.traineeId)) || (t.qrId && byQrId.get(t.qrId));
          if (!recordMatchesExisting(existing, data)) {
            const filter = t.traineeId ? { traineeId: t.traineeId } : { qrId: t.qrId };
            traineeOps.push({
              updateOne: {
                filter,
                update: { $set: data },
                upsert: true,
              },
            });
          }
        }
        if (traineeOps.length > 0) {
          await Trainee.bulkWrite(traineeOps, { ordered: false });
          wrote.trainees = true;
          anyWrite = true;
        }
      }

      if (Array.isArray(db.attendance) && db.attendance.length > 0) {
        const byKey = new Map();
        for (const ex of existingAttendance) {
          const key = ex.traineeId ? `T:${ex.traineeId}:${ex.date}` : `Q:${ex.qrId}:${ex.date}`;
          byKey.set(key, ex);
        }
        const attOps = [];
        for (const a of db.attendance) {
          if (!a || (!a.traineeId && !a.qrId) || !a.date) continue;
          const key = a.traineeId ? `T:${a.traineeId}:${a.date}` : `Q:${a.qrId}:${a.date}`;
          const data = sanitizeForSet(a);
          if (!recordMatchesExisting(byKey.get(key), data)) {
            const filter = a.traineeId
              ? { traineeId: a.traineeId, date: a.date }
              : { qrId: a.qrId, date: a.date };
            attOps.push({
              updateOne: {
                filter,
                update: { $set: data },
                upsert: true,
              },
            });
          }
        }
        if (attOps.length > 0) {
          await Attendance.bulkWrite(attOps, { ordered: false });
          wrote.attendance = true;
          anyWrite = true;
        }
      }

      const diffById = async (items, existingList, Model, keyName) => {
        if (!Array.isArray(items) || items.length === 0) return;
        const byId = new Map(existingList.map((doc) => [doc.id, doc]));
        const ops = [];
        for (const item of items) {
          if (!item || !item.id) continue;
          const data = sanitizeForSet(item);
          if (!recordMatchesExisting(byId.get(item.id), data)) {
            ops.push({
              updateOne: {
                filter: { id: item.id },
                update: { $set: data },
                upsert: true,
              },
            });
          }
        }
        if (ops.length > 0) {
          await Model.bulkWrite(ops, { ordered: false });
          wrote[keyName] = true;
          anyWrite = true;
        }
      };

      await Promise.all([
        diffById(db.leaves, existingLeaves, Leave, 'leaves'),
        diffById(db.outingVacate, existingOutingVacate, OutingVacate, 'outingVacate'),
        diffById(db.resignations, existingResignations, Resignation, 'resignations'),
        diffById(db.remarks, existingRemarks, Remark, 'remarks'),
      ]);

      if (Array.isArray(db.roomHistory) && db.roomHistory.length > 0) {
        const rhKey = (rh) =>
          `${rh.traineeId}|${rh.changeDate}|${rh.newHostel}|${rh.newRoom}|${rh.prevHostel || ''}|${rh.prevRoom || ''}`;
        const byRh = new Map(existingRoomHistory.map((rh) => [rhKey(rh), rh]));
        const rhOps = [];
        for (const rh of db.roomHistory) {
          if (!rh || !rh.traineeId) continue;
          const data = sanitizeForSet(rh);
          if (!recordMatchesExisting(byRh.get(rhKey(rh)), data)) {
            rhOps.push({
              updateOne: {
                filter: {
                  traineeId: rh.traineeId,
                  changeDate: rh.changeDate,
                  newHostel: rh.newHostel,
                  newRoom: rh.newRoom,
                  prevHostel: rh.prevHostel || '',
                  prevRoom: rh.prevRoom || '',
                },
                update: { $set: data },
                upsert: true,
              },
            });
          }
        }
        if (rhOps.length > 0) {
          await RoomHistory.bulkWrite(rhOps, { ordered: false });
          wrote.roomHistory = true;
          anyWrite = true;
        }
      }

      if (db.dailySummary && typeof db.dailySummary === 'object') {
        const dsList = Array.isArray(db.dailySummary)
          ? db.dailySummary
          : Object.entries(db.dailySummary).map(([date, val]) => ({ date, ...val }));
        const byDate = new Map(existingDailySummaries.map((ds) => [ds.date, ds]));
        const dsOps = [];
        for (const ds of dsList) {
          if (!ds || !ds.date) continue;
          const data = sanitizeForSet(ds);
          if (!recordMatchesExisting(byDate.get(ds.date), data)) {
            dsOps.push({
              updateOne: {
                filter: { date: ds.date },
                update: { $set: data },
                upsert: true,
              },
            });
          }
        }
        if (dsOps.length > 0) {
          await DailySummary.bulkWrite(dsOps, { ordered: false });
          wrote.dailySummary = true;
          anyWrite = true;
        }
      }
    }

    if (isSuper && config && typeof config === 'object') {
      const mergedConfig = sanitizeForSet(withDefaults(config));
      if (!recordMatchesExisting(existingConfigDoc, mergedConfig)) {
        await Config.findOneAndUpdate(
          { key: 'main' },
          { $set: mergedConfig },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        );
        wrote.config = true;
        anyWrite = true;
      }
    }

    if (isSuper && Array.isArray(roles) && roles.length > 0) {
      let roleList = [...roles];
      if (!roleList.some((r) => r.id === SUPER_ROLE)) {
        roleList = [DEFAULT_ROLES[0], ...roleList];
      }
      const byRole = new Map((existingRoleDocs || []).map((r) => [r.id, r]));
      const roleOps = [];
      for (const r of roleList) {
        if (!r || !r.id) continue;
        const normalizedRole = normalizeRole(r);
        const data = sanitizeForSet(normalizedRole);
        if (!recordMatchesExisting(byRole.get(r.id), data)) {
          roleOps.push({
            updateOne: {
              filter: { id: r.id },
              update: { $set: data },
              upsert: true,
            },
          });
        }
      }
      if (roleOps.length > 0) {
        await Role.bulkWrite(roleOps, { ordered: false });
        wrote.roles = true;
        anyWrite = true;
      }
    }

    if (!anyWrite) {
      // Nothing modified: return current snapshot directly without redundant DB writes/re-reads
      const rev = await getRev();
      const dailySummary = {};
      for (const ds of existingDailySummaries) {
        if (ds && ds.date) dailySummary[ds.date] = ds;
      }
      let outRoles = existingRoleDocs || [];
      if (!outRoles || outRoles.length === 0) outRoles = DEFAULT_ROLES;
      else if (!outRoles.some((r) => r.id === SUPER_ROLE)) outRoles = [DEFAULT_ROLES[0], ...outRoles];
      outRoles = outRoles.map(normalizeRole);

      let users = [];
      if (isSuper) {
        const userDocs = await User.find({}, { passwordHash: 0, _id: 0, __v: 0 }).maxTimeMS(10000).lean();
        users = userDocs.map((u) => ({
          id: u.id,
          name: u.name,
          username: u.username,
          email: u.email || '',
          mobile: u.mobile || '',
          roleId: u.roleId,
          active: u.active,
        }));
      }

      const cfgDoc = existingConfigDoc || (await Config.findOne({ key: 'main' }, { _id: 0, __v: 0, key: 0 }).maxTimeMS(10000).lean());
      return res.json({
        rev,
        db: {
          hostels: existingHostels,
          trainees: existingTrainees,
          attendance: existingAttendance,
          leaves: existingLeaves,
          outingVacate: existingOutingVacate,
          resignations: existingResignations,
          remarks: existingRemarks,
          roomHistory: existingRoomHistory,
          dailySummary,
        },
        config: withDefaults(cfgDoc || DEFAULT_CONFIG),
        roles: outRoles,
        users,
      });
    }

    await bumpRev();
    const updatedState = await buildStateForUser(req.user);
    return res.json(updatedState);
  } catch (err) {
    console.error('Error in PUT /api/state:', err?.message || err);
    if (isDbConnectivityError(err) || mongoose.connection.readyState !== 1) {
      return res.status(503).json({
        error: 'Database connection timed out or is temporarily unavailable. Please try again in a moment.',
        code: 'DATABASE_UNAVAILABLE',
        retryable: true,
      });
    }
    const status = err.status || err.statusCode || (err.name === 'ValidationError' ? 400 : 500);
    return res.status(status).json({
      error: err.message || 'Failed to save application state',
      code: err.code || (status === 400 ? 'VALIDATION_ERROR' : status === 409 ? 'CONFLICT' : 'INTERNAL_SERVER_ERROR'),
    });
  }
});


// ---------------- Email & Verification Control (Super Admin Only) ----------------
router.get('/config/email-verification-control', auth, async (req, res) => {
  try {
    const configDoc = await Config.findOne({ key: 'main' }).lean();
    const config = withDefaults(configDoc || DEFAULT_CONFIG);
    return res.json({
      ok: true,
      emailVerificationControl: config.emailVerificationControl,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.patch('/config/email-verification-control', auth, requireSuper, async (req, res) => {
  try {
    const updates = req.body || {};
    const configDoc = await Config.findOne({ key: 'main' }).lean();
    const current = configDoc?.emailVerificationControl || DEFAULT_CONFIG.emailVerificationControl;

    const newControl = {
      welcomeEmail: updates.welcomeEmail !== undefined ? Boolean(updates.welcomeEmail) : (current.welcomeEmail !== false),
      idCardEmail: updates.idCardEmail !== undefined ? Boolean(updates.idCardEmail) : (current.idCardEmail !== false),
      registrationCompleteEmail: updates.registrationCompleteEmail !== undefined ? Boolean(updates.registrationCompleteEmail) : (current.registrationCompleteEmail !== false),
      approvalEmail: updates.approvalEmail !== undefined ? Boolean(updates.approvalEmail) : (current.approvalEmail !== false),
      registrationOtp: updates.registrationOtp !== undefined ? Boolean(updates.registrationOtp) : (current.registrationOtp !== false),
      emailVerification: updates.emailVerification !== undefined ? Boolean(updates.emailVerification) : (current.emailVerification !== false),
      configuredAt: new Date(),
      configuredBy: req.user.username || req.user.name || 'Super Admin',
    };

    const updated = await Config.findOneAndUpdate(
      { key: 'main' },
      { $set: { emailVerificationControl: newControl } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    await bumpRev();

    return res.json({
      ok: true,
      message: 'Email & Verification Control settings updated successfully.',
      emailVerificationControl: updated.emailVerificationControl,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

export default router;
