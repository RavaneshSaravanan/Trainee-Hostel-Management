import express from 'express';
import { auth, requireReports } from '../middleware/auth.js';
import { Hostel } from '../models/Hostel.js';
import { Trainee } from '../models/Trainee.js';
import { Attendance } from '../models/Attendance.js';
import { Leave } from '../models/Leave.js';
import { OutingVacate } from '../models/OutingVacate.js';
import { Resignation } from '../models/Resignation.js';
import { DailySummary } from '../models/DailySummary.js';
import { computeSummary, dayCounts, occupantsOf, addDays, fmtDate, ROOM_HOLDING_STATUSES } from '../utils/summary.js';
import { computeValidity, classifyTrainee, todayStr } from '../utils/validity.js';
import { getEffectiveApplicationStatus } from '../utils/applicationStatus.js';

const router = express.Router();

const REPORT_TITLES = {
  monthly: 'Monthly Trainee Summary',
  'hostel-occupancy': 'Hostel-wise Occupancy Summary',
  hostel: 'Hostel-wise Summary',
  occupancy: 'Room Occupancy',
  attendance: 'Attendance Summary',
  daily: 'Daily Attendance Summary',
  outing: 'Outing Summary',
  leave: 'Leave Summary',
  tempvacate: 'Leave Summary',
  permvacate: 'Permanent Vacate Summary',
  resignation: 'Resignation Summary',
};

router.get('/reports', auth, requireReports, async (req, res) => {
  try {
    const {
      type = 'monthly',
      from = '',
      to = '',
      hostel = '',
      shift = '',
      employmentStatus = '',
      hostelStatus = '',
    } = req.query || {};

    const [hostels, allTrainees, attendance, leaves, outingVacate, resignations, dailySummaries] = await Promise.all([
      Hostel.find({}).lean(),
      Trainee.find({}).lean(),
      Attendance.find({}).lean(),
      Leave.find({}).lean(),
      OutingVacate.find({}).lean(),
      Resignation.find({}).lean(),
      DailySummary.find({}).lean(),
    ]);

    const dailySummaryMap = {};
    for (const ds of dailySummaries) {
      if (ds && ds.date) dailySummaryMap[ds.date] = ds;
    }

    const db = {
      hostels,
      trainees: allTrainees,
      attendance,
      leaves,
      outingVacate,
      resignations,
      dailySummary: dailySummaryMap,
    };

    // Filter trainees based on query parameters
    const trainees = allTrainees.filter((t) => {
      if (hostel && t.hostel !== hostel) return false;
      if (employmentStatus && t.employmentStatus !== employmentStatus) return false;
      if (hostelStatus && t.hostelStatus !== hostelStatus) return false;
      return true;
    });

    const ids = new Set(trainees.map((t) => t.traineeId));
    const nameOf = (id) => (allTrainees.find((t) => t.traineeId === id) || {}).name || '';

    let headers = [];
    let rows = [];
    let extraStats = null;

    if (type === 'hostel-occupancy') {
      const targetDate = to || todayStr();
      const targetHostels = hostel ? db.hostels.filter((h) => h.name === hostel) : db.hostels;
      const classFilter = String(req.query.classification || req.query.occupancyClassification || 'ALL').toUpperCase();

      headers = ['Hostel Name', 'Total Occupied', 'Free Trainees', 'Paid Trainees', 'Available Beds'];
      rows = [];

      let totalOccupiedSum = 0;
      let totalFreeSum = 0;
      let totalPaidSum = 0;
      let totalAvailableSum = 0;

      for (const h of targetHostels) {
        const cap = (h.rooms || []).reduce((s, r) => s + (r.capacity || 0), 0);
        const occupiedTrainees = allTrainees.filter(
          (t) => t.hostel === h.name && ROOM_HOLDING_STATUSES.includes(t.hostelStatus)
        );

        let freeCount = 0;
        let paidCount = 0;

        for (const t of occupiedTrainees) {
          const c = classifyTrainee(t, targetDate);
          if (c.isPaid) {
            paidCount++;
          } else {
            freeCount++;
          }
        }

        const totalOccupied = occupiedTrainees.length;
        const availableBeds = Math.max(0, cap - totalOccupied);

        if (classFilter === 'FREE' && freeCount === 0 && totalOccupied > 0) continue;
        if (classFilter === 'PAID' && paidCount === 0 && totalOccupied > 0) continue;

        totalOccupiedSum += totalOccupied;
        totalFreeSum += freeCount;
        totalPaidSum += paidCount;
        totalAvailableSum += availableBeds;

        rows.push([h.name, totalOccupied, freeCount, paidCount, availableBeds]);
      }

      extraStats = {
        totalHostels: targetHostels.length,
        totalOccupiedTrainees: totalOccupiedSum,
        totalFreeTrainees: totalFreeSum,
        totalPaidTrainees: totalPaidSum,
        totalAvailableBeds: totalAvailableSum,
      };
    } else if (type === 'hostel') {
      headers = ['Hostel', 'Total Trainees', 'Active', 'On Leave', 'Outing', 'Temp. Vacate', 'Perm. Vacate', 'Occupancy'];
      rows = db.hostels.map((h) => {
        const list = trainees.filter((t) => t.hostel === h.name);
        const cap = h.rooms.reduce((s, r) => s + (r.capacity || 0), 0);
        const occ = h.rooms.reduce((s, r) => s + occupantsOf(db, h.name, r.no).length, 0);
        const n = (st) => list.filter((t) => t.hostelStatus === st).length;
        return [
          h.name,
          list.length,
          n('ACTIVE'),
          n('ON LEAVE'),
          n('OUTING'),
          n('TEMPORARY VACATE'),
          n('PERMANENT VACATE'),
          `${occ}/${cap}`,
        ];
      });
    } else if (type === 'occupancy') {
      headers = ['Hostel', 'Room', 'Occupied', 'Capacity', 'Utilisation'];
      rows = [];
      db.hostels
        .filter((h) => !hostel || h.name === hostel)
        .forEach((h) =>
          h.rooms.forEach((r) => {
            const occ = occupantsOf(db, h.name, r.no).length;
            const util = r.capacity ? `${Math.round((occ / r.capacity) * 100)}%` : '0%';
            rows.push([h.name, r.no, occ, r.capacity, util]);
          })
        );
    } else if (type === 'attendance') {
      headers = ['Trainee ID', 'Name', 'A', 'B', 'C', 'G', '12HRS', 'WO', 'L', 'OUTING'];
      rows = trainees.map((t) => {
        const s = computeSummary(db, t.traineeId, from, to);
        return [t.traineeId, t.name, s.A, s.B, s.C, s.G, s.H12, s.WO, s.L, s.OUT];
      });
    } else if (type === 'daily') {
      headers = ['Date', 'A', 'B', 'C', 'G', '12HRS', 'WO', 'L', 'OUTING', 'Total'];
      rows = [];
      for (let d = from, n = 0; d <= to && n < 366; d = addDays(d, 1), n++) {
        const c = dayCounts(db, d);
        if (c.total) {
          rows.push([
            fmtDate(d),
            c.final.A,
            c.final.B,
            c.final.C,
            c.final.G,
            c.final['12HRS'],
            c.final.WO,
            c.final.L,
            c.final.OUTING,
            c.total,
          ]);
        }
      }
    } else if (type === 'leave' || type === 'tempvacate') {
      headers = ['App ID', 'Trainee ID', 'Name', 'Start Date', 'Expected Return', 'Destination', 'Reason', 'Status'];
      const leaveFromOv = db.outingVacate
        .filter((o) => {
          if (!ids.has(o.traineeId) || !['LEAVE', 'TEMPORARY VACATE'].includes(o.type)) return false;
          const start = o.outDate || o.fromDate || o.applicationDate || o.date || '';
          const end = o.inDate || o.expectedReturnDate || o.expectedReturn || start;
          return (!from || end >= from) && (!to || start <= to);
        })
        .map((o) => [
          o.id,
          o.traineeId,
          o.traineeName || nameOf(o.traineeId),
          fmtDate(o.outDate || o.fromDate || o.date),
          o.inDate ? fmtDate(o.inDate) : o.expectedReturnDate || o.expectedReturn ? fmtDate(o.expectedReturnDate || o.expectedReturn) : '—',
          o.destination || '—',
          o.reason || '—',
          getEffectiveApplicationStatus(o),
        ]);
      const legacyLeaves = db.leaves
        .filter((l) => ids.has(l.traineeId) && (!from || (l.toDate || l.fromDate) >= from) && (!to || l.fromDate <= to))
        .map((l) => [
          l.id,
          l.traineeId,
          l.traineeName || nameOf(l.traineeId),
          fmtDate(l.fromDate),
          fmtDate(l.toDate),
          '—',
          l.reason || l.leaveType || '—',
          l.status || 'APPROVED',
        ]);
      rows = [...leaveFromOv, ...legacyLeaves];
    } else if (type === 'outing' || type === 'permvacate') {
      const isPv = type === 'permvacate';
      const ty = isPv ? 'PERMANENT VACATE' : 'OUTING';
      headers = isPv
        ? ['App ID', 'Trainee ID', 'Name', 'Requested Vacate Date', 'Actual Vacate Date', 'Forwarding Address', 'Reason', 'Status']
        : ['App ID', 'Trainee ID', 'Name', 'Outing Date', 'Expected Return', 'Destination', 'Purpose', 'Status'];
      rows = db.outingVacate
        .filter((o) => {
          if (!ids.has(o.traineeId) || o.type !== ty) return false;
          const start = o.requestedVacateDate || o.outDate || o.fromDate || o.applicationDate || o.date || '';
          const end = isPv
            ? o.actualVacateDate || '9999-12-31'
            : o.inDate || o.expectedReturnDate || o.expectedReturn || start;
          return (!to || start <= to) && (!from || end >= from);
        })
        .map((o) =>
          isPv
            ? [
                o.id,
                o.traineeId,
                o.traineeName || nameOf(o.traineeId),
                fmtDate(o.requestedVacateDate || o.outDate || o.fromDate),
                o.actualVacateDate ? fmtDate(o.actualVacateDate) : '—',
                o.forwardingAddress || o.destination || '—',
                o.reason || '—',
                getEffectiveApplicationStatus(o),
              ]
            : [
                o.id,
                o.traineeId,
                o.traineeName || nameOf(o.traineeId),
                fmtDate(o.outDate || o.fromDate || o.date),
                o.inDate ? fmtDate(o.inDate) : o.expectedReturnDate || o.expectedReturn ? fmtDate(o.expectedReturnDate || o.expectedReturn) : '—',
                o.destination || '—',
                o.purpose || o.reason || '—',
                getEffectiveApplicationStatus(o),
              ]
        );
    } else if (type === 'resignation') {
      headers = ['Trainee ID', 'Name', 'Resignation Date', 'Last Working Date', 'Reason', 'Status'];
      rows = db.resignations
        .filter((r) => ids.has(r.traineeId) && r.resignationDate >= from && r.resignationDate <= to)
        .map((r) => [r.traineeId, nameOf(r.traineeId), fmtDate(r.resignationDate), fmtDate(r.lastWorkingDate), r.reason, r.status]);
    } else {
      // Module 8: Monthly Hostel Occupancy & Living-Days Report
      headers = [
        'Trainee ID',
        'Name',
        'Hostel',
        'Room',
        'Working Days',
        'Week Off',
        'Leave',
        'Outing',
        'Temp. Vacate',
        'Perm. Vacate',
        'Living Days',
        'Vacated Days',
        'Free Trainees',
        'Paid Trainees',
        'Free Living Days',
        'Paid Living Days',
        'Total Living Days',
      ];

      let sumFreeDays = 0;
      let sumPaidDays = 0;
      let sumTotalDays = 0;
      const freeTraineeIds = new Set();
      const paidTraineeIds = new Set();

      rows = trainees.map((t) => {
        const s = computeSummary(db, t.traineeId, from, to);
        if (s.isFreeTrainee) freeTraineeIds.add(t.traineeId);
        if (s.isPaidTrainee) paidTraineeIds.add(t.traineeId);
        sumFreeDays += s.freeLivingDays;
        sumPaidDays += s.paidLivingDays;
        sumTotalDays += s.totalLivingDays;

        return [
          t.traineeId,
          t.name,
          t.hostel || '—',
          t.roomNo || '—',
          s.workingDays,
          s.WO,
          s.L,
          s.OUT,
          s.tempVacateDays,
          s.permVacateDays,
          s.livingDays,
          s.vacatedDays,
          s.isFreeTrainee ? 1 : 0,
          s.isPaidTrainee ? 1 : 0,
          s.freeLivingDays,
          s.paidLivingDays,
          s.totalLivingDays,
        ];
      });

      extraStats = {
        totalFreeTrainees: freeTraineeIds.size,
        totalPaidTrainees: paidTraineeIds.size,
        totalFreeLivingDays: sumFreeDays,
        totalPaidLivingDays: sumPaidDays,
        grandTotalLivingDays: sumTotalDays,
      };
    }

    const title = REPORT_TITLES[type] || 'Report Summary';

    return res.json({
      ok: true,
      type,
      title,
      headers,
      rows,
      count: rows.length,
      extraStats,
      summary: extraStats,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Dedicated endpoint for Hostel-wise Occupancy Summary with Free and Paid Counts
router.get('/reports/hostel-occupancy', auth, requireReports, async (req, res) => {
  try {
    const {
      hostel = '',
      classification = 'ALL',
      occupancyClassification = '',
      date = '',
      to = '',
    } = req.query || {};

    const targetDate = date || to || todayStr();
    const classFilter = String(occupancyClassification || classification || 'ALL').toUpperCase();

    const [hostels, allTrainees] = await Promise.all([
      Hostel.find({}).lean(),
      Trainee.find({}).lean(),
    ]);

    const targetHostels = hostel ? hostels.filter((h) => h.name === hostel) : hostels;
    const headers = ['Hostel Name', 'Total Occupied', 'Free Trainees', 'Paid Trainees', 'Available Beds'];
    const rows = [];

    let totalOccupiedSum = 0;
    let totalFreeSum = 0;
    let totalPaidSum = 0;
    let totalAvailableSum = 0;

    for (const h of targetHostels) {
      const cap = (h.rooms || []).reduce((s, r) => s + (r.capacity || 0), 0);
      const occupiedTrainees = allTrainees.filter(
        (t) => t.hostel === h.name && ROOM_HOLDING_STATUSES.includes(t.hostelStatus)
      );

      let freeCount = 0;
      let paidCount = 0;

      for (const t of occupiedTrainees) {
        const c = classifyTrainee(t, targetDate);
        if (c.isPaid) {
          paidCount++;
        } else {
          freeCount++;
        }
      }

      const totalOccupied = occupiedTrainees.length;
      const availableBeds = Math.max(0, cap - totalOccupied);

      if (classFilter === 'FREE' && freeCount === 0 && totalOccupied > 0) continue;
      if (classFilter === 'PAID' && paidCount === 0 && totalOccupied > 0) continue;

      totalOccupiedSum += totalOccupied;
      totalFreeSum += freeCount;
      totalPaidSum += paidCount;
      totalAvailableSum += availableBeds;

      rows.push([h.name, totalOccupied, freeCount, paidCount, availableBeds]);
    }

    const summary = {
      totalHostels: targetHostels.length,
      totalOccupiedTrainees: totalOccupiedSum,
      totalFreeTrainees: totalFreeSum,
      totalPaidTrainees: totalPaidSum,
      totalAvailableBeds: totalAvailableSum,
    };

    return res.json({
      ok: true,
      type: 'hostel-occupancy',
      title: 'Hostel-wise Occupancy Summary',
      headers,
      rows,
      summary,
      extraStats: summary,
      count: rows.length,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

export default router;
