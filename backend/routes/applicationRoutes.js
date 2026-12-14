import express from 'express';
import { auth, requirePagePermission, requireSuper } from '../middleware/auth.js';
import { OutingVacate } from '../models/OutingVacate.js';
import { Trainee } from '../models/Trainee.js';
import { bumpRev } from '../models/Meta.js';
import { currentTimeStr, formatDurationMs, parseIstDateTime, todayStr } from '../utils/dates.js';
import { calculateDuration, getNextRecordId } from './recordsRoutes.js';
import {
  getEffectiveApplicationStatus,
  isActiveOutTransaction,
  isBlockingActiveApplication,
  isOverdueMovement,
} from '../utils/applicationStatus.js';

const router = express.Router();

const MODULE_CONFIGS = [
  {
    slug: 'outing-applications',
    pageId: 'outing',
    types: ['OUTING'],
    canonicalType: 'OUTING',
    idPrefix: 'OUT',
    departStatus: 'OUTSIDE',
    traineeActiveStatus: 'OUTING',
    label: 'Outing',
    isPermanentVacate: false,
  },
  {
    slug: 'leave-applications',
    pageId: 'leave',
    types: ['LEAVE', 'TEMPORARY VACATE'],
    canonicalType: 'LEAVE',
    idPrefix: 'LV',
    departStatus: 'ON LEAVE',
    traineeActiveStatus: 'ON LEAVE',
    label: 'Leave',
    isPermanentVacate: false,
  },
  {
    slug: 'permanent-vacate-applications',
    pageId: 'permanent-vacate',
    types: ['PERMANENT VACATE'],
    canonicalType: 'PERMANENT VACATE',
    idPrefix: 'PV',
    departStatus: 'COMPLETED',
    traineeActiveStatus: 'PERMANENT VACATE',
    label: 'Permanent Vacate',
    isPermanentVacate: true,
  },
];

function cleanPhone(raw) {
  const digits = String(raw || '').replace(/[^\d+]/g, '').trim();
  const bare = digits.replace(/\D/g, '');
  if (bare.length < 10 || bare.length > 15) return '';
  return digits;
}

function actorOf(user) {
  return user ? `${user.name} (${user.roleId})` : 'System';
}

function decorateRecord(doc, traineeByKey = null) {
  const effectiveStatus = getEffectiveApplicationStatus(doc);
  const tidKey = String(doc.traineeId || '').trim().toUpperCase();
  const qidKey = String(doc.qrId || '').trim().toUpperCase();
  const trainee =
    (traineeByKey && ((tidKey && traineeByKey.get(tidKey)) || (qidKey && traineeByKey.get(qidKey)))) || null;

  const isOverdue = isOverdueMovement(doc);
  let duration = doc.duration || '';
  if (effectiveStatus === 'IN' && (!duration || duration === '—')) {
    if (doc.outDateTime && doc.inDateTime) {
      duration = formatDurationMs(new Date(doc.inDateTime).getTime() - new Date(doc.outDateTime).getTime());
    } else if (doc.outDate && doc.outTime && doc.inDate && doc.inTime) {
      duration = calculateDuration(doc.outDate, doc.outTime, doc.inDate, doc.inTime);
    }
  }

  let liveDuration = '';
  if (effectiveStatus === 'OUT') {
    const startMs = doc.outDateTime
      ? new Date(doc.outDateTime).getTime()
      : doc.departedAt
      ? new Date(doc.departedAt).getTime()
      : parseIstDateTime(doc.outDate || doc.fromDate || doc.date, doc.outTime || '00:00')?.getTime();
    if (Number.isFinite(startMs)) {
      liveDuration = formatDurationMs(Math.max(0, Date.now() - startMs));
    }
  }

  return {
    ...doc,
    roomNo: doc.roomNo || trainee?.roomNo || '',
    hostel: doc.hostel || trainee?.hostel || '',
    mobile: doc.mobile || doc.contactNumber || trainee?.mobile || '',
    department:
      doc.department || trainee?.custom?.department || trainee?.qualification || trainee?.designation || '',
    movementType: doc.movementType || (doc.type === 'TEMPORARY VACATE' ? 'LEAVE' : doc.type),
    effectiveStatus,
    isOverdue,
    duration,
    liveDuration,
    displayType: doc.type === 'TEMPORARY VACATE' ? 'LEAVE' : doc.type,
    applicationDate:
      doc.applicationDate ||
      doc.date ||
      (doc.createdAt ? new Date(doc.createdAt).toISOString().slice(0, 10) : ''),
  };
}

function buildModuleStats(records, cfg) {
  if (cfg.isPermanentVacate) {
    return {
      total: records.length,
      pending: records.filter((r) => r.effectiveStatus === 'PENDING').length,
      approved: records.filter((r) => r.effectiveStatus === 'APPROVED').length,
      rejected: records.filter((r) => r.effectiveStatus === 'REJECTED').length,
      completed: records.filter((r) => r.effectiveStatus === 'COMPLETED').length,
    };
  }
  return {
    total: records.length,
    out: records.filter((r) => r.effectiveStatus === 'OUT').length,
    in: records.filter((r) => r.effectiveStatus === 'IN').length,
    overdue: records.filter((r) => r.isOverdue).length,
  };
}

async function restoreTraineeHostelStatusAfterIn(record) {
  const trainee = await Trainee.findOne({
    $or: [
      ...(record.traineeId ? [{ traineeId: record.traineeId }] : []),
      ...(record.qrId ? [{ qrId: record.qrId }] : []),
    ],
  });
  if (!trainee || ['PERMANENT VACATE', 'RESIGNED', 'REJECTED', 'INACTIVE'].includes(trainee.hostelStatus)) {
    return;
  }
  const otherDocs = await OutingVacate.find({
    id: { $ne: record.id },
    $or: [
      ...(trainee.traineeId ? [{ traineeId: trainee.traineeId }] : []),
      ...(trainee.qrId ? [{ qrId: trainee.qrId }] : []),
    ],
    type: { $in: ['OUTING', 'LEAVE', 'TEMPORARY VACATE'] },
  }).lean();
  const stillOut = otherDocs.find((d) => isActiveOutTransaction(d));
  const nextStatus = stillOut
    ? stillOut.type === 'OUTING'
      ? 'OUTING'
      : 'ON LEAVE'
    : 'ACTIVE';
  if (trainee.hostelStatus !== nextStatus) {
    trainee.hostelStatus = nextStatus;
    await trainee.save();
  }
}

for (const cfg of MODULE_CONFIGS) {
  const guard = requirePagePermission(cfg.pageId);

  // 1. LIST & FILTER RECORDS
  router.get(`/${cfg.slug}`, auth, guard, async (req, res) => {
    try {
      const { q = '', status = '', from = '', to = '', traineeId = '', traineeName = '' } = req.query || {};
      const cleanTrainee = String(traineeId || '').trim().toLowerCase();
      const cleanName = String(traineeName || '').trim().toLowerCase();

      const [rawDocs, traineesList] = await Promise.all([
        OutingVacate.find({ type: { $in: cfg.types } }).sort({ createdAt: -1 }).lean(),
        Trainee.find({}, 'traineeId qrId roomNo hostel mobile qualification designation custom').lean(),
      ]);

      const traineeByKey = new Map();
      for (const tr of traineesList) {
        if (tr.traineeId) traineeByKey.set(String(tr.traineeId).trim().toUpperCase(), tr);
        if (tr.qrId) traineeByKey.set(String(tr.qrId).trim().toUpperCase(), tr);
      }

      const allDecorated = rawDocs.map((doc) => decorateRecord(doc, traineeByKey));
      const stats = buildModuleStats(allDecorated, cfg);

      const lc = String(q || '').trim().toLowerCase();
      const cleanStatus = String(status || '').trim().toUpperCase();

      const records = allDecorated.filter((rec) => {
        if (cleanTrainee) {
          const tid = String(rec.traineeId || '').toLowerCase();
          const qid = String(rec.qrId || '').toLowerCase();
          if (!tid.includes(cleanTrainee) && !qid.includes(cleanTrainee)) {
            return false;
          }
        }
        if (cleanName && !String(rec.traineeName || '').toLowerCase().includes(cleanName)) {
          return false;
        }
        if (cleanStatus && rec.effectiveStatus !== cleanStatus) {
          return false;
        }
        if (lc) {
          const hay = [
            rec.id,
            rec.traineeId,
            rec.qrId,
            rec.traineeName,
            rec.roomNo,
            rec.destination,
            rec.forwardingAddress,
            rec.purpose,
            rec.reason,
            rec.leaveType,
          ].map((v) => String(v || '').toLowerCase());
          if (!hay.some((v) => v.includes(lc))) return false;
        }
        const dateVal = String(
          rec.requestedVacateDate || rec.outDate || rec.fromDate || rec.applicationDate || rec.date || ''
        ).slice(0, 10);
        if (from && (!dateVal || dateVal < String(from).trim())) return false;
        if (to && (!dateVal || dateVal > String(to).trim())) return false;
        return true;
      });

      return res.json({ ok: true, stats, records });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  // 2. ADMIN CREATE RECORD (Outing & Leave record OUT directly without approval; Permanent Vacate keeps approval workflow)
  router.post(`/${cfg.slug}`, auth, guard, async (req, res) => {
    try {
      const body = req.body || {};
      const cleanId = String(body.traineeId || body.qrOrId || '').trim().toUpperCase();
      if (!cleanId) return res.status(400).json({ error: 'Trainee ID is required.' });

      const trainee = await Trainee.findOne({ $or: [{ traineeId: cleanId }, { qrId: cleanId }] });
      if (!trainee) return res.status(404).json({ error: `Trainee "${cleanId}" not found.` });
      if (trainee.hostelStatus === 'PERMANENT VACATE') {
        return res.status(409).json({ error: `${trainee.name} has already permanently vacated the hostel.` });
      }

      const existing = await OutingVacate.find({
        $or: [
          ...(trainee.traineeId ? [{ traineeId: trainee.traineeId }] : []),
          ...(trainee.qrId ? [{ qrId: trainee.qrId }] : []),
        ],
        type: { $in: cfg.types },
      }).lean();

      const blocking = cfg.isPermanentVacate
        ? existing.find((e) => ['PENDING', 'APPROVED', 'COMPLETED'].includes(getEffectiveApplicationStatus(e)))
        : existing.find((e) => isActiveOutTransaction(e));

      if (blocking) {
        return res.status(409).json({
          error: cfg.isPermanentVacate
            ? `${trainee.name} already has an active ${cfg.label} application (${blocking.id} · ${getEffectiveApplicationStatus(blocking)}).`
            : `${trainee.name} already has an active ${cfg.label} OUT transaction (${blocking.id}). Please record IN first.`,
        });
      }

      const actor = actorOf(req.user);
      const appDate = todayStr();
      const contactNumber = body.contactNumber
        ? cleanPhone(body.contactNumber)
        : cleanPhone(trainee.mobile) || '';
      if (body.contactNumber && !contactNumber) {
        return res.status(400).json({ error: 'Contact Number must contain 10–15 digits.' });
      }

      const requestedStage = String(body.initialStage || 'PENDING').trim().toUpperCase();

      if (cfg.isPermanentVacate) {
        const requestedVacateDate = String(body.requestedVacateDate || body.outDate || appDate).trim();
        const reason = String(body.reason || '').trim();
        const forwardingAddress = String(body.forwardingAddress || body.destination || '').trim();
        if (!reason) return res.status(400).json({ error: 'Reason for Permanent Vacate is required.' });
        if (!forwardingAddress) return res.status(400).json({ error: 'Forwarding Address is required.' });

        const id = await getNextRecordId(OutingVacate, cfg.idPrefix);
        const startApproved = requestedStage === 'APPROVED';
        const record = await OutingVacate.create({
          id,
          traineeId: trainee.traineeId || '',
          qrId: trainee.qrId || '',
          traineeName: trainee.name,
          hostel: trainee.hostel || '',
          roomNo: trainee.roomNo || '',
          type: 'PERMANENT VACATE',
          purpose: reason,
          reason,
          forwardingAddress,
          destination: forwardingAddress,
          contactNumber,
          applicationDate: appDate,
          requestedVacateDate,
          actualVacateDate: '',
          outDate: requestedVacateDate,
          fromDate: requestedVacateDate,
          date: appDate,
          isCompleted: false,
          status: startApproved ? 'APPROVED' : 'PENDING',
          workflowStep: startApproved ? 'APPROVED' : 'PENDING',
          approvedBy: startApproved ? actor : '',
          approvedAt: startApproved ? new Date() : null,
          remarks: String(body.remarks || '').trim(),
          statusHistory: [
            {
              status: startApproved ? 'APPROVED' : 'PENDING',
              action: 'CREATED_BY_ADMIN',
              remarks: startApproved ? 'Created & approved by staff' : 'Created by staff',
              updatedBy: actor,
              updatedAt: new Date(),
            },
          ],
          submissionSource: 'ADMIN',
          recordedBy: actor,
        });
        await bumpRev();
        return res.status(201).json({ ok: true, record: decorateRecord(record.toObject()) });
      }

      const outDate = String(body.outDate || body.leaveStartDate || appDate).trim();
      const outTime = String(body.outTime || body.departureTime || currentTimeStr()).trim();
      const expectedReturnDate = String(body.expectedReturnDate || outDate).trim();
      const expectedReturnTime = String(body.expectedReturnTime || '').trim();
      const destination = String(body.destination || '').trim();
      const purpose = String(body.purpose || body.reason || '').trim();
      const leaveType = cfg.canonicalType === 'LEAVE' ? String(body.leaveType || 'Casual Leave').trim() : '';

      if (!destination) return res.status(400).json({ error: 'Destination is required.' });
      if (!purpose) return res.status(400).json({ error: `${cfg.label} reason is required.` });
      if (expectedReturnDate < outDate) {
        return res.status(400).json({ error: 'Expected Return Date cannot be before Out Date.' });
      }
      if (cfg.canonicalType === 'OUTING' && expectedReturnDate === outDate && expectedReturnTime && expectedReturnTime < outTime) {
        return res.status(400).json({ error: 'Expected Return Time cannot be before Out Time.' });
      }

      const actualNow = new Date();
      const outDateTime = parseIstDateTime(outDate, outTime) || actualNow;
      const expectedReturnDateTime = parseIstDateTime(expectedReturnDate, expectedReturnTime || '23:59');
      const department = trainee.custom?.department || trainee.qualification || trainee.designation || '';
      const id = await getNextRecordId(OutingVacate, cfg.idPrefix);

      const record = await OutingVacate.create({
        id,
        traineeId: trainee.traineeId || trainee.qrId || '',
        qrId: trainee.qrId || '',
        traineeName: trainee.name,
        mobile: trainee.mobile || contactNumber || '',
        hostel: trainee.hostel || '',
        roomNo: trainee.roomNo || '',
        department,
        type: cfg.canonicalType,
        movementType: cfg.canonicalType,
        leaveType,
        purpose,
        reason: purpose,
        destination,
        contactNumber: contactNumber || trainee.mobile || '',
        applicationDate: appDate,
        outDate,
        outTime,
        outDateTime,
        expectedReturnDate,
        expectedReturn: expectedReturnDate,
        expectedReturnTime,
        expectedReturnDateTime,
        inDate: '',
        inTime: '',
        inDateTime: null,
        duration: '',
        isCompleted: false,
        date: appDate,
        fromDate: outDate,
        status: 'OUT',
        workflowStep: 'OUT',
        activeOutLockKey: `${trainee._id}:${cfg.canonicalType}`,
        departedBy: actor,
        departedAt: actualNow,
        remarks: String(body.remarks || '').trim(),
        statusHistory: [
          {
            status: 'OUT',
            action: 'OUT_RECORDED',
            remarks: String(body.remarks || '').trim() || `Marked OUT at ${outDate} ${outTime} by ${actor}`,
            updatedBy: actor,
            updatedAt: actualNow,
          },
        ],
        submissionSource: 'ADMIN',
        recordedBy: actor,
      });

      trainee.hostelStatus = cfg.traineeActiveStatus;
      await trainee.save();
      await bumpRev();
      return res.status(201).json({
        ok: true,
        message: `${trainee.name} marked OUT (${record.id}).`,
        record: decorateRecord(record.toObject()),
      });
    } catch (err) {
      if (err.code === 11000 && err.keyPattern?.activeOutLockKey) {
        return res.status(409).json({
          error: `Duplicate OUT blocked: This trainee already has an active ${cfg.label} OUT transaction.`,
        });
      }
      return res.status(500).json({ error: err.message });
    }
  });

  // 3. MARK RETURNED (IN) for Outing & Leave (no approval/reject/depart steps)
  if (!cfg.isPermanentVacate) {
    router.patch(`/${cfg.slug}/:id/return`, auth, guard, async (req, res) => {
      try {
        const record = await OutingVacate.findOne({ id: req.params.id, type: { $in: cfg.types } });
        if (!record) return res.status(404).json({ error: `${cfg.label} record "${req.params.id}" not found.` });

        const currentStatus = getEffectiveApplicationStatus(record);
        if (currentStatus !== 'OUT') {
          return res.status(400).json({
            error: `Only active OUT transactions can be marked IN (current status: ${currentStatus}).`,
          });
        }

        const inDate = String(req.body?.inDate || todayStr()).trim();
        const inTime = String(req.body?.inTime || currentTimeStr()).trim();
        const remarks = String(req.body?.remarks || '').trim();
        const depDate = record.outDate || record.fromDate || record.date || todayStr();
        const depTime = record.outTime || '00:00';

        const startDt = parseIstDateTime(depDate, depTime) || new Date(`${depDate}T${depTime}`);
        const endDt = parseIstDateTime(inDate, inTime) || new Date(`${inDate}T${inTime}`);
        if (isNaN(endDt.getTime()) || endDt < startDt) {
          return res.status(400).json({ error: 'Return date and time cannot be before OUT date and time.' });
        }

        const actor = actorOf(req.user);
        const now = new Date();
        const duration = calculateDuration(depDate, depTime, inDate, inTime);

        const updatePayload = {
          inDate,
          inTime,
          inDateTime: endDt,
          duration,
          isCompleted: true,
          expectedReturn: inDate,
          status: 'IN',
          workflowStep: 'IN',
          returnedBy: actor,
          returnedAt: now,
          closedBy: actor,
        };
        if (remarks) {
          updatePayload.returnRemarks = remarks;
          updatePayload.remarks = record.remarks ? `${record.remarks}; Return: ${remarks}` : remarks;
        }

        const updated = await OutingVacate.findOneAndUpdate(
          { _id: record._id, isCompleted: false },
          {
            $set: updatePayload,
            $unset: { activeOutLockKey: 1 },
            $push: {
              statusHistory: {
                status: 'IN',
                action: 'IN_RECORDED',
                remarks: remarks || `Returned at ${inDate} ${inTime} (${duration})`,
                updatedBy: actor,
                updatedAt: now,
              },
            },
          },
          { new: true }
        ).lean();

        if (!updated) {
          return res.status(409).json({ error: `${cfg.label} record ${record.id} is already marked IN.` });
        }

        await restoreTraineeHostelStatusAfterIn(updated);
        await bumpRev();

        return res.json({
          ok: true,
          message: `IN recorded for ${updated.traineeName}. Duration outside: ${duration}.`,
          record: decorateRecord(updated),
        });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    });
  } else {
    // PERMANENT VACATE keeps existing approval & finalization workflow
    router.patch(`/${cfg.slug}/:id/approve`, auth, guard, async (req, res) => {
      try {
        const record = await OutingVacate.findOne({ id: req.params.id, type: { $in: cfg.types } });
        if (!record) return res.status(404).json({ error: `${cfg.label} application "${req.params.id}" not found.` });

        const currentStatus = getEffectiveApplicationStatus(record);
        if (currentStatus !== 'PENDING') {
          return res.status(400).json({
            error: `Only PENDING applications can be approved (current status: ${currentStatus}).`,
          });
        }

        const actor = actorOf(req.user);
        const remarks = String(req.body?.remarks || '').trim();
        record.status = 'APPROVED';
        record.workflowStep = 'APPROVED';
        record.approvedBy = actor;
        record.approvedAt = new Date();
        if (!Array.isArray(record.statusHistory)) record.statusHistory = [];
        record.statusHistory.push({
          status: 'APPROVED',
          action: 'APPROVED',
          remarks: remarks || 'Approved by admin',
          updatedBy: actor,
          updatedAt: new Date(),
        });
        await record.save();
        await bumpRev();

        return res.json({
          ok: true,
          message: `${cfg.label} application ${record.id} approved.`,
          record: decorateRecord(record.toObject()),
        });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    });

    router.patch(`/${cfg.slug}/:id/reject`, auth, guard, async (req, res) => {
      try {
        const record = await OutingVacate.findOne({ id: req.params.id, type: { $in: cfg.types } });
        if (!record) return res.status(404).json({ error: `${cfg.label} application "${req.params.id}" not found.` });

        const currentStatus = getEffectiveApplicationStatus(record);
        if (!['PENDING', 'APPROVED'].includes(currentStatus)) {
          return res.status(400).json({
            error: `Cannot reject ${cfg.label} application in "${currentStatus}" status.`,
          });
        }

        const actor = actorOf(req.user);
        const rejectionReason = String(req.body?.reason || req.body?.rejectionReason || req.body?.remarks || '').trim();
        if (!rejectionReason) {
          return res.status(400).json({ error: 'Rejection reason is required.' });
        }

        record.status = 'REJECTED';
        record.workflowStep = 'REJECTED';
        record.rejectedBy = actor;
        record.rejectedAt = new Date();
        record.rejectionReason = rejectionReason;
        record.isCompleted = false;
        if (!Array.isArray(record.statusHistory)) record.statusHistory = [];
        record.statusHistory.push({
          status: 'REJECTED',
          action: 'REJECTED',
          remarks: rejectionReason,
          updatedBy: actor,
          updatedAt: new Date(),
        });
        await record.save();
        await bumpRev();

        return res.json({
          ok: true,
          message: `${cfg.label} application ${record.id} rejected.`,
          record: decorateRecord(record.toObject()),
        });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    });

    router.patch(`/${cfg.slug}/:id/finalize`, auth, guard, async (req, res) => {
      try {
        const record = await OutingVacate.findOne({ id: req.params.id, type: 'PERMANENT VACATE' });
        if (!record) return res.status(404).json({ error: `Permanent Vacate application "${req.params.id}" not found.` });

        const currentStatus = getEffectiveApplicationStatus(record);
        if (currentStatus !== 'APPROVED') {
          return res.status(400).json({
            error: `Application must be APPROVED before confirming final vacate (current status: ${currentStatus}).`,
          });
        }

        const actualVacateDate = String(req.body?.actualVacateDate || record.requestedVacateDate || todayStr()).trim();
        const remarks = String(req.body?.remarks || '').trim();
        const actor = actorOf(req.user);

        record.actualVacateDate = actualVacateDate;
        record.expectedReturn = actualVacateDate;
        record.status = 'COMPLETED';
        record.workflowStep = 'COMPLETED';
        record.isCompleted = true;
        record.finalizedBy = actor;
        record.finalizedAt = new Date();
        record.closedBy = actor;
        if (remarks) {
          record.returnRemarks = remarks;
          record.remarks = record.remarks ? `${record.remarks}; Final Vacate: ${remarks}` : remarks;
        }
        if (!Array.isArray(record.statusHistory)) record.statusHistory = [];
        record.statusHistory.push({
          status: 'COMPLETED',
          action: 'FINAL_VACATE_CONFIRMED',
          remarks: `Final vacate confirmed for ${actualVacateDate}${remarks ? ` (${remarks})` : ''}`,
          updatedBy: actor,
          updatedAt: new Date(),
        });
        await record.save();

        // Update existing trainee lifecycle state WITHOUT deleting trainee or any historical records
        await Trainee.updateOne(
          {
            $or: [
              ...(record.traineeId ? [{ traineeId: record.traineeId }] : []),
              ...(record.qrId ? [{ qrId: record.qrId }] : []),
            ],
          },
          { $set: { hostelStatus: 'PERMANENT VACATE', qrStatus: 'INACTIVE' } }
        );

        await bumpRev();
        return res.json({
          ok: true,
          message: `Permanent Vacate finalized for ${record.traineeName} on ${actualVacateDate}. All trainee history & records preserved.`,
          record: decorateRecord(record.toObject()),
        });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    });

    router.patch(`/${cfg.slug}/:id/actual-date`, auth, guard, async (req, res) => {
      try {
        const record = await OutingVacate.findOne({ id: req.params.id, type: 'PERMANENT VACATE' });
        if (!record) return res.status(404).json({ error: `Permanent Vacate application "${req.params.id}" not found.` });

        const currentStatus = getEffectiveApplicationStatus(record);
        if (!['APPROVED', 'COMPLETED'].includes(currentStatus)) {
          return res.status(400).json({
            error: `Actual vacate date can only be updated for Approved or Completed applications.`,
          });
        }

        const actualVacateDate = String(req.body?.actualVacateDate || '').trim();
        if (!actualVacateDate) return res.status(400).json({ error: 'Actual Vacate Date is required.' });

        const actor = actorOf(req.user);
        record.actualVacateDate = actualVacateDate;
        record.expectedReturn = actualVacateDate;
        if (!Array.isArray(record.statusHistory)) record.statusHistory = [];
        record.statusHistory.push({
          status: currentStatus,
          action: 'ACTUAL_VACATE_DATE_UPDATED',
          remarks: `Actual vacate date updated to ${actualVacateDate}`,
          updatedBy: actor,
          updatedAt: new Date(),
        });
        await record.save();
        await bumpRev();

        return res.json({
          ok: true,
          message: `Actual vacate date updated to ${actualVacateDate}.`,
          record: decorateRecord(record.toObject()),
        });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    });
  }

  // 4. SUPER ADMIN DELETE
  router.delete(`/${cfg.slug}/:id`, auth, requireSuper, async (req, res) => {
    try {
      const record = await OutingVacate.findOne({ id: req.params.id, type: { $in: cfg.types } });
      if (!record) return res.status(404).json({ error: `${cfg.label} record "${req.params.id}" not found.` });

      const wasActiveOut = !cfg.isPermanentVacate && isActiveOutTransaction(record);
      await OutingVacate.deleteOne({ id: record.id });

      if (wasActiveOut) {
        await restoreTraineeHostelStatusAfterIn(record);
      }

      await bumpRev();
      return res.json({ ok: true, id: record.id, message: `${cfg.label} record ${record.id} deleted.` });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });
}

export default router;
