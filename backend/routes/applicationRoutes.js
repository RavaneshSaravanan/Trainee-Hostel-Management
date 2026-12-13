import express from 'express';
import { auth, requirePagePermission, requireSuper } from '../middleware/auth.js';
import { OutingVacate } from '../models/OutingVacate.js';
import { Trainee } from '../models/Trainee.js';
import { bumpRev } from '../models/Meta.js';
import { todayStr } from '../utils/dates.js';

function currentTimeStr() {
  const tz = process.env.APP_TIMEZONE || 'Asia/Kolkata';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date());
    if (/^\d{2}:\d{2}$/.test(parts)) return parts;
  } catch {
    // fallback below
  }
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
import { calculateDuration, getNextRecordId } from './recordsRoutes.js';
import {
  getEffectiveApplicationStatus,
  isBlockingActiveApplication,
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

function decorateRecord(doc) {
  const effectiveStatus = getEffectiveApplicationStatus(doc);
  return {
    ...doc,
    effectiveStatus,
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
  const activeKey = cfg.canonicalType === 'LEAVE' ? 'onLeave' : 'outside';
  const activeVal = cfg.canonicalType === 'LEAVE' ? 'ON LEAVE' : 'OUTSIDE';
  return {
    total: records.length,
    pending: records.filter((r) => r.effectiveStatus === 'PENDING').length,
    approved: records.filter((r) => r.effectiveStatus === 'APPROVED').length,
    rejected: records.filter((r) => r.effectiveStatus === 'REJECTED').length,
    [activeKey]: records.filter((r) => r.effectiveStatus === activeVal).length,
    returned: records.filter((r) => r.effectiveStatus === 'RETURNED').length,
    overdue: records.filter((r) => r.effectiveStatus === 'OVERDUE').length,
  };
}

for (const cfg of MODULE_CONFIGS) {
  const guard = requirePagePermission(cfg.pageId);

  // 1. LIST & FILTER APPLICATIONS
  router.get(`/${cfg.slug}`, auth, guard, async (req, res) => {
    try {
      const { q = '', status = '', from = '', to = '', traineeId = '' } = req.query || {};
      const cleanTrainee = String(traineeId || '').trim().toUpperCase();
      const rawDocs = await OutingVacate.find({ type: { $in: cfg.types } })
        .sort({ createdAt: -1 })
        .lean();

      const allDecorated = rawDocs.map(decorateRecord);
      const stats = buildModuleStats(allDecorated, cfg);

      const lc = String(q || '').trim().toLowerCase();
      const cleanStatus = String(status || '').trim().toUpperCase();

      const records = allDecorated.filter((rec) => {
        if (cleanTrainee && rec.traineeId?.toUpperCase() !== cleanTrainee && rec.qrId?.toUpperCase() !== cleanTrainee) {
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
            rec.destination,
            rec.forwardingAddress,
            rec.purpose,
            rec.reason,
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

  // 2. ADMIN CREATE APPLICATION (starts PENDING unless initialStage specifies APPROVED / DEPARTED)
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
        : existing.find((e) => isBlockingActiveApplication(e));

      if (blocking) {
        return res.status(409).json({
          error: `${trainee.name} already has an active ${cfg.label} application (${blocking.id} · ${getEffectiveApplicationStatus(blocking)}).`,
        });
      }

      const actor = actorOf(req.user);
      const appDate = todayStr();
      const contactNumber = body.contactNumber ? cleanPhone(body.contactNumber) : cleanPhone(trainee.mobile) || '';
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
      if (!purpose) return res.status(400).json({ error: `${cfg.label} reason / purpose is required.` });
      if (expectedReturnDate < outDate) {
        return res.status(400).json({ error: 'Expected Return Date cannot be before Departure Date.' });
      }
      if (cfg.canonicalType === 'OUTING' && expectedReturnDate === outDate && expectedReturnTime && expectedReturnTime < outTime) {
        return res.status(400).json({ error: 'Expected Return Time cannot be before Departure Time.' });
      }

      const id = await getNextRecordId(OutingVacate, cfg.idPrefix);
      const isDepartNow = requestedStage === 'DEPARTED';
      const isApproved = requestedStage === 'APPROVED' || isDepartNow;

      const status = isDepartNow ? cfg.departStatus : isApproved ? 'APPROVED' : 'PENDING';
      const workflowStep = isDepartNow ? 'DEPARTED' : isApproved ? 'APPROVED' : 'PENDING';

      const record = await OutingVacate.create({
        id,
        traineeId: trainee.traineeId || '',
        qrId: trainee.qrId || '',
        traineeName: trainee.name,
        hostel: trainee.hostel || '',
        roomNo: trainee.roomNo || '',
        type: cfg.canonicalType,
        purpose,
        reason: purpose,
        destination,
        contactNumber,
        applicationDate: appDate,
        outDate,
        outTime,
        expectedReturnDate,
        expectedReturn: expectedReturnDate,
        expectedReturnTime,
        inDate: '',
        inTime: '',
        duration: '',
        isCompleted: false,
        date: appDate,
        fromDate: outDate,
        status,
        workflowStep,
        approvedBy: isApproved ? actor : '',
        approvedAt: isApproved ? new Date() : null,
        departedBy: isDepartNow ? actor : '',
        departedAt: isDepartNow ? new Date() : null,
        remarks: String(body.remarks || '').trim(),
        statusHistory: [
          {
            status,
            action: isDepartNow ? 'CREATED_AND_DEPARTED' : isApproved ? 'CREATED_AND_APPROVED' : 'CREATED_BY_ADMIN',
            remarks: String(body.remarks || '').trim() || `Created by ${actor}`,
            updatedBy: actor,
            updatedAt: new Date(),
          },
        ],
        submissionSource: 'ADMIN',
        recordedBy: actor,
      });

      if (isDepartNow) {
        trainee.hostelStatus = cfg.traineeActiveStatus;
        await trainee.save();
      }
      await bumpRev();
      return res.status(201).json({ ok: true, record: decorateRecord(record.toObject()) });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  // 3. APPROVE APPLICATION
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

  // 4. REJECT APPLICATION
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

  // 5. MARK AS DEPARTED / RETURNED (Outing & Leave) OR FINALIZE / ACTUAL DATE (Permanent Vacate)
  if (!cfg.isPermanentVacate) {
    router.patch(`/${cfg.slug}/:id/depart`, auth, guard, async (req, res) => {
      try {
        const record = await OutingVacate.findOne({ id: req.params.id, type: { $in: cfg.types } });
        if (!record) return res.status(404).json({ error: `${cfg.label} application "${req.params.id}" not found.` });

        const currentStatus = getEffectiveApplicationStatus(record);
        if (currentStatus !== 'APPROVED') {
          return res.status(400).json({
            error: `Application must be APPROVED before marking as departed (current status: ${currentStatus}).`,
          });
        }

        const actor = actorOf(req.user);
        const outDate = String(req.body?.outDate || record.outDate || todayStr()).trim();
        const outTime = String(req.body?.outTime || record.outTime || currentTimeStr()).trim();
        const remarks = String(req.body?.remarks || '').trim();

        record.outDate = outDate;
        record.fromDate = outDate;
        record.outTime = outTime;
        record.status = cfg.departStatus;
        record.workflowStep = 'DEPARTED';
        record.departedBy = actor;
        record.departedAt = new Date();
        if (!Array.isArray(record.statusHistory)) record.statusHistory = [];
        record.statusHistory.push({
          status: cfg.departStatus,
          action: 'MARKED_DEPARTED',
          remarks: remarks || `Departed at ${outDate} ${outTime}`,
          updatedBy: actor,
          updatedAt: new Date(),
        });
        await record.save();

        await Trainee.updateOne(
          {
            $or: [
              ...(record.traineeId ? [{ traineeId: record.traineeId }] : []),
              ...(record.qrId ? [{ qrId: record.qrId }] : []),
            ],
            hostelStatus: { $nin: ['PERMANENT VACATE', 'RESIGNED'] },
          },
          { $set: { hostelStatus: cfg.traineeActiveStatus } }
        );

        await bumpRev();
        return res.json({
          ok: true,
          message: `${record.traineeName} marked as ${cfg.departStatus}.`,
          record: decorateRecord(record.toObject()),
        });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    });

    router.patch(`/${cfg.slug}/:id/return`, auth, guard, async (req, res) => {
      try {
        const record = await OutingVacate.findOne({ id: req.params.id, type: { $in: cfg.types } });
        if (!record) return res.status(404).json({ error: `${cfg.label} application "${req.params.id}" not found.` });

        const currentStatus = getEffectiveApplicationStatus(record);
        if (!['OUTSIDE', 'ON LEAVE', 'OVERDUE'].includes(currentStatus)) {
          return res.status(400).json({
            error: `Only departed trainees (${cfg.departStatus} / OVERDUE) can be marked returned (current status: ${currentStatus}).`,
          });
        }

        const inDate = String(req.body?.inDate || todayStr()).trim();
        const inTime = String(req.body?.inTime || currentTimeStr()).trim();
        const remarks = String(req.body?.remarks || '').trim();
        const depDate = record.outDate || record.fromDate || record.date || todayStr();
        const depTime = record.outTime || '00:00';

        const startDt = new Date(`${depDate}T${depTime}`);
        const endDt = new Date(`${inDate}T${inTime}`);
        if (isNaN(endDt.getTime()) || endDt < startDt) {
          return res.status(400).json({ error: 'Return date and time cannot be before departure date and time.' });
        }

        const actor = actorOf(req.user);
        const duration = calculateDuration(depDate, depTime, inDate, inTime);

        record.inDate = inDate;
        record.inTime = inTime;
        record.duration = duration;
        record.isCompleted = true;
        record.expectedReturn = inDate;
        record.status = 'RETURNED';
        record.workflowStep = 'RETURNED';
        record.returnedBy = actor;
        record.returnedAt = new Date();
        record.closedBy = actor;
        if (remarks) {
          record.returnRemarks = remarks;
          record.remarks = record.remarks ? `${record.remarks}; Return: ${remarks}` : remarks;
        }
        if (!Array.isArray(record.statusHistory)) record.statusHistory = [];
        record.statusHistory.push({
          status: 'RETURNED',
          action: 'MARKED_RETURNED',
          remarks: remarks || `Returned at ${inDate} ${inTime} (${duration})`,
          updatedBy: actor,
          updatedAt: new Date(),
        });
        await record.save();

        await Trainee.updateOne(
          {
            $or: [
              ...(record.traineeId ? [{ traineeId: record.traineeId }] : []),
              ...(record.qrId ? [{ qrId: record.qrId }] : []),
            ],
            hostelStatus: { $in: ['OUTING', 'ON LEAVE', 'TEMPORARY VACATE'] },
          },
          { $set: { hostelStatus: 'ACTIVE' } }
        );

        await bumpRev();
        return res.json({
          ok: true,
          message: `Return recorded for ${record.traineeName}. Duration: ${duration}.`,
          record: decorateRecord(record.toObject()),
        });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    });
  } else {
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

  // 6. SUPER ADMIN DELETE
  router.delete(`/${cfg.slug}/:id`, auth, requireSuper, async (req, res) => {
    try {
      const record = await OutingVacate.findOne({ id: req.params.id, type: { $in: cfg.types } });
      if (!record) return res.status(404).json({ error: `${cfg.label} record "${req.params.id}" not found.` });

      if (!cfg.isPermanentVacate && ['OUTSIDE', 'ON LEAVE', 'OVERDUE'].includes(getEffectiveApplicationStatus(record))) {
        await Trainee.updateOne(
          {
            $or: [
              ...(record.traineeId ? [{ traineeId: record.traineeId }] : []),
              ...(record.qrId ? [{ qrId: record.qrId }] : []),
            ],
            hostelStatus: { $in: ['OUTING', 'ON LEAVE', 'TEMPORARY VACATE'] },
          },
          { $set: { hostelStatus: 'ACTIVE' } }
        );
      }

      await OutingVacate.deleteOne({ id: record.id });
      await bumpRev();
      return res.json({ ok: true, id: record.id, message: `${cfg.label} record ${record.id} deleted.` });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });
}

export default router;
