import express from 'express';
import { auth, requirePagePermission } from '../middleware/auth.js';
import {
  buildHostelAttendanceReport,
  buildAttendanceExcelBuffer,
} from '../services/attendanceReportService.js';

const router = express.Router();

// GET /api/attendance-report — Hostel-wise daily attendance JSON
router.get('/attendance-report', auth, requirePagePermission('attendance-report'), async (req, res) => {
  try {
    const { date = '', hostel = '', shift = '', status = '', q = '' } = req.query || {};
    const report = await buildHostelAttendanceReport({ date, hostel, shift, status, q });
    return res.json(report);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Failed to generate attendance report.' });
  }
});

// GET /api/attendance-report/export — Download formatted .xlsx report matching active filters
router.get('/attendance-report/export', auth, requirePagePermission('attendance-report'), async (req, res) => {
  try {
    const { date = '', hostel = '', shift = '', status = '', q = '' } = req.query || {};
    const report = await buildHostelAttendanceReport({ date, hostel, shift, status, q });
    const buffer = buildAttendanceExcelBuffer(report);
    const filename = `Hostel_Attendance_Report_${report.date}.xlsx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(buffer);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Failed to export attendance Excel file.' });
  }
});

export default router;
