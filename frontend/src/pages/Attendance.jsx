import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store.jsx';
import { ATT_CODES, ATT_LABELS, SHIFTS, SHIFT_OPTIONS } from '../data/constants.js';
import { ATTENDANCE_SHIFT_FILTERS, buildDailyAttendanceSplit } from '../utils/attendanceSplit.js';

const getShiftLabel = (s) => (s === 'WO' ? 'Week Off' : s === 'L' ? 'Leave' : `${s} Shift`);
import { Avatar, Badge, Card, Icon, Table } from '../components/ui.jsx';
import ErrorBoundary from '../components/ErrorBoundary.jsx';
import QrScanner from '../components/QrScanner.jsx';
import QrSelfServiceCard from '../components/QrSelfServiceCard.jsx';
import { fmtDate, todayStr } from '../utils/dates.js';
import { dayCounts } from '../utils/summary.js';
import { api } from '../utils/api.js';

// Web Audio API beep synthesizer for rapid feedback (no audio asset files needed)
function playBeep(type = 'success') {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === 'success') {
      osc.frequency.setValueAtTime(880, ctx.currentTime); // High pitch (A5)
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    } else if (type === 'duplicate') {
      osc.frequency.setValueAtTime(320, ctx.currentTime); // Medium alert tone
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      osc.start();
      osc.stop(ctx.currentTime + 0.25);
    } else {
      osc.frequency.setValueAtTime(180, ctx.currentTime); // Low error buzz
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    }
  } catch (e) {
    // Gracefully handle browser autoplay policies
  }
}

/* ---------------- High-Volume Attendance Scanner (Modes 1 & 2) ---------------- */
function Scan() {
  const { notify } = useStore();
  const today = todayStr();

  // Persistent settings across hundreds of scans
  const [shift, setShift] = useState('A');
  const [date, setDate] = useState(today);
  const [mode, setMode] = useState('camera'); // 'camera' | 'manual'
  const [cameraActive, setCameraActive] = useState(false);
  const [manualQuery, setManualQuery] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Live session statistics
  const [stats, setStats] = useState({ total: 0, success: 0, duplicate: 0, error: 0 });
  const [lastResult, setLastResult] = useState(null); // { ok, type, trainee, message, time }
  const [sessionScans, setSessionScans] = useState([]);

  const inputRef = useRef(null);

  // Auto-focus on input in manual mode
  useEffect(() => {
    if (mode === 'manual' && inputRef.current) {
      inputRef.current.focus();
    }
  }, [mode]);

  // Core high-volume scan processor
  const handleProcessScan = async (qrOrId, method = 'QR_SCAN') => {
    let cleanInput = String(qrOrId || '').trim();
    const urlMatch = cleanInput.match(/#\/verify\/([A-Za-z0-9_-]+)/);
    if (urlMatch) {
      cleanInput = urlMatch[1];
    }
    if (!cleanInput) return;

    setSubmitting(true);
    try {
      const res = await api('/api/attendance/scan', {
        method: 'POST',
        body: {
          qrOrId: cleanInput,
          shift,
          date,
          method,
        },
      });

      // Successful Attendance Recorded
      playBeep('success');
      setStats((s) => ({ ...s, total: s.total + 1, success: s.success + 1 }));
      const timeStr = new Date().toLocaleTimeString('en-IN');
      setLastResult({
        ok: true,
        type: 'SUCCESS',
        trainee: res.trainee,
        message:
          shift === 'WO'
            ? `Marked Week Off (${res.trainee?.name || cleanInput})`
            : shift === 'L'
            ? `Marked Leave (${res.trainee?.name || cleanInput})`
            : `Marked Present (${shift} Shift)`,
        time: timeStr,
      });

      setSessionScans((prev) => [
        {
          id: Date.now(),
          time: timeStr,
          traineeId: res.trainee.traineeId,
          name: res.trainee.name,
          photo: res.trainee.photo,
          room: res.trainee.roomNo ? `${res.trainee.hostel} · Room ${res.trainee.roomNo}` : '—',
          shift,
          status: shift === 'WO' ? 'WEEK OFF' : shift === 'L' ? 'LEAVE' : 'PRESENT',
          method: method === 'QR_SCAN' ? 'Camera' : 'Manual / Scanner Gun',
        },
        ...prev.slice(0, 49),
      ]);
    } catch (err) {
      const timeStr = new Date().toLocaleTimeString('en-IN');
      if (err.data?.duplicate) {
        // Duplicate Attendance (Already Scanned)
        playBeep('duplicate');
        setStats((s) => ({ ...s, total: s.total + 1, duplicate: s.duplicate + 1 }));
        setLastResult({
          ok: false,
          type: 'DUPLICATE',
          trainee: err.data?.trainee,
          message:
            err.message ||
            (shift === 'WO'
              ? 'Already Marked for Week Off today'
              : shift === 'L'
              ? 'Already Marked for Leave today'
              : `Already Scanned for ${shift} Shift today`),
          time: timeStr,
        });

        setSessionScans((prev) => [
          {
            id: Date.now(),
            time: timeStr,
            traineeId: err.data?.trainee?.traineeId || cleanInput,
            name: err.data?.trainee?.name || 'Trainee',
            photo: err.data?.trainee?.photo || '',
            room: '—',
            shift,
            status: 'ALREADY SCANNED',
            method: method === 'QR_SCAN' ? 'Camera' : 'Manual / Scanner Gun',
          },
          ...prev.slice(0, 49),
        ]);
      } else {
        // Invalid QR or Ineligible Trainee
        playBeep('error');
        setStats((s) => ({ ...s, total: s.total + 1, error: s.error + 1 }));
        setLastResult({
          ok: false,
          type: 'DENIED',
          trainee: err.data?.trainee,
          message: err.message || 'Attendance Denied: Ineligible or invalid ID',
          time: timeStr,
        });

        setSessionScans((prev) => [
          {
            id: Date.now(),
            time: timeStr,
            traineeId: err.data?.trainee?.traineeId || cleanInput,
            name: err.data?.trainee?.name || 'Invalid / Denied',
            photo: err.data?.trainee?.photo || '',
            room: '—',
            shift,
            status: 'DENIED',
            method: method === 'QR_SCAN' ? 'Camera' : 'Manual / Scanner Gun',
          },
          ...prev.slice(0, 49),
        ]);
      }
    } finally {
      setSubmitting(false);
      // Auto re-focus immediately for fast repetitive scanning
      if (mode === 'manual' && inputRef.current) {
        inputRef.current.focus();
      }
    }
  };

  const handleManualSubmit = (e) => {
    e.preventDefault();
    if (!manualQuery.trim()) return;
    handleProcessScan(manualQuery.trim(), 'MANUAL_ENTRY');
    setManualQuery('');
  };

  return (
    <>
      {/* Session Settings Bar: Persistent Shift and Date */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="attendance-toolbar">
          <div className="attendance-filters">
            <div className="attendance-filter-group attendance-shift-group">
              <label className="field-label" style={{ fontWeight: 600 }}>Active Attendance Shift *</label>
              <div className="seg-wrap">
                {SHIFT_OPTIONS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`seg-btn ${shift === s.id ? 'on' : ''}`}
                    onClick={() => {
                      setShift(s.id);
                      notify(`Active Shift set to ${s.label}.`);
                    }}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="attendance-filter-group">
              <label className="field-label" style={{ fontWeight: 600 }}>Attendance Date</label>
              <input
                className="input"
                type="date"
                value={date}
                max={today}
                onChange={(e) => setDate(e.target.value || today)}
              />
            </div>
          </div>

          <div className="scan-mode-btns">
            <button
              className={`btn ${mode === 'camera' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => { setMode('camera'); setCameraActive(true); }}
            >
              <Icon name="camera" size={16} /> Mode 1: Continuous Camera
            </button>
            <button
              className={`btn ${mode === 'manual' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => { setMode('manual'); setCameraActive(false); }}
            >
              <Icon name="scan" size={16} /> Mode 2: Fast ID Entry
            </button>
          </div>
        </div>
      </div>

      {/* Real-time Session KPI Tiles */}
      <div className="kpi-grid" style={{ marginBottom: 16 }}>
        <div className="card kpi-card">
          <div className="kpi-label">Session Total Scanned</div>
          <div className="kpi-value">{stats.total}</div>
        </div>
        <div className="card kpi-card" style={{ borderLeft: '4px solid #16a34a' }}>
          <div className="kpi-label" style={{ color: '#16a34a' }}>Successfully Marked</div>
          <div className="kpi-value" style={{ color: '#16a34a' }}>{stats.success}</div>
        </div>
        <div className="card kpi-card" style={{ borderLeft: '4px solid #ea580c' }}>
          <div className="kpi-label" style={{ color: '#ea580c' }}>Duplicates Blocked</div>
          <div className="kpi-value" style={{ color: '#ea580c' }}>{stats.duplicate}</div>
        </div>
        <div className="card kpi-card" style={{ borderLeft: '4px solid #dc2626' }}>
          <div className="kpi-label" style={{ color: '#dc2626' }}>Denied / Invalids</div>
          <div className="kpi-value" style={{ color: '#dc2626' }}>{stats.error}</div>
        </div>
      </div>

      <div className="grid-2">
        {/* Active Scanning Box */}
        <Card title={mode === 'camera' ? 'Mode 1 — Continuous QR Scanner' : 'Mode 2 — High-Speed Manual ID / Barcode Gun'}>
          {mode === 'camera' ? (
            <div>
              <div style={{ marginBottom: 12 }}>
                {!cameraActive ? (
                  <button className="btn btn-primary btn-block" onClick={() => setCameraActive(true)}>
                    <Icon name="camera" size={16} /> Start Continuous Camera Scanner
                  </button>
                ) : (
                  <QrScanner
                    onScan={(text) => handleProcessScan(text, 'QR_SCAN')}
                    onClose={() => setCameraActive(false)}
                  />
                )}
              </div>
              <p className="muted" style={{ fontSize: 13, margin: 0 }}>
                💡 Position the trainee attendance QR card in front of the camera. The scanner continuously records attendance for <strong>{getShiftLabel(shift)}</strong> with instant audio feedback.
              </p>
            </div>
          ) : (
            <form onSubmit={handleManualSubmit}>
              <label className="field-label">Trainee ID / QR ID (Barcode Gun or Keyboard Entry)</label>
              <div className="scan-row" style={{ marginTop: 6 }}>
                <input
                  ref={inputRef}
                  className="input"
                  value={manualQuery}
                  onChange={(e) => setManualQuery(e.target.value)}
                  disabled={submitting}
                  autoFocus
                />
                <button className="btn btn-primary" type="submit" disabled={submitting || !manualQuery.trim()}>
                  {submitting ? 'Marking…' : 'Submit'}
                </button>
              </div>
              <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
                ⚡ Auto-refocus is active. USB scanner guns or typing + Enter will submit instantly and prepare for the next trainee.
              </p>
            </form>
          )}

          {/* Flash Feedback Card for Last Scanned Trainee */}
          {lastResult && (
            <div
              style={{
                marginTop: 18,
                padding: 14,
                borderRadius: 10,
                border: '1px solid',
                borderColor:
                  lastResult.type === 'SUCCESS' ? '#16a34a' : lastResult.type === 'DUPLICATE' ? '#ea580c' : '#dc2626',
                background:
                  lastResult.type === 'SUCCESS'
                    ? 'rgba(22, 163, 74, 0.08)'
                    : lastResult.type === 'DUPLICATE'
                    ? 'rgba(234, 88, 12, 0.08)'
                    : 'rgba(220, 38, 38, 0.08)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                {lastResult.trainee?.photo ? (
                  <img
                    src={lastResult.trainee.photo}
                    alt=""
                    style={{ width: 48, height: 48, borderRadius: '50%', objectFit: 'cover' }}
                  />
                ) : (
                  <div
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: '50%',
                      background: '#cbd5e1',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontWeight: 700,
                    }}
                  >
                    {lastResult.trainee?.name ? lastResult.trainee.name.slice(0, 2).toUpperCase() : 'TR'}
                  </div>
                )}
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ fontSize: 16 }}>{lastResult.trainee?.name || 'Trainee ID Scan'}</strong>
                    <span style={{ fontSize: 12, color: '#64748b' }}>{lastResult.time}</span>
                  </div>
                  <div style={{ fontSize: 13, marginTop: 2 }}>{lastResult.message}</div>
                </div>
              </div>
            </div>
          )}
        </Card>

        {/* Live Session Recent Scans Log Table */}
        <Card title={`Live Scans Log (${sessionScans.length} logged)`} noPad>
          <Table
            headers={['Time', 'Trainee ID', 'Name', 'Room', 'Shift', 'Status', 'Method']}
            empty="No scans in this session yet. Begin scanning or entering IDs above."
            rows={sessionScans.map((s) => [
              s.time,
              <strong>{s.traineeId}</strong>,
              s.name,
              s.room,
              <span className="chip">{getShiftLabel(s.shift)}</span>,
              <span
                className={`chip ${
                  s.status === 'PRESENT'
                    ? 'chip-green'
                    : s.status === 'WEEK OFF'
                    ? 'chip-blue'
                    : s.status === 'LEAVE'
                    ? 'chip-amber'
                    : s.status === 'ALREADY SCANNED'
                    ? 'chip-orange'
                    : 'chip-red'
                }`}
              >
                {s.status}
              </span>,
              s.method,
            ])}
          />
        </Card>
      </div>
    </>
  );
}

/* ---------------- Tab 2: Daily Attendance Summary (Counts Per Code) ---------------- */
function Summary() {
  const { db, startDay, saveDaySummary, notify } = useStore();
  const today = todayStr();
  const [date, setDate] = useState(today);
  const day = (db.dailySummary || {})[date] || {};
  const c = dayCounts(db, date);
  const [manual, setManual] = useState({});

  useEffect(() => {
    setManual({ ...(day.manual || {}) });
  }, [date]); // eslint-disable-line react-hooks/exhaustive-deps

  const BLOCKED = ['PENDING REVIEW', 'RESIGNED', 'PERMANENT VACATE', 'INACTIVE'];
  const expected = db.trainees.filter(
    (t) => !BLOCKED.includes(t.hostelStatus) && t.employmentStatus === 'ACTIVE'
  ).length;

  const typed = (code) => manual[code] !== undefined && manual[code] !== '';
  const finalOf = (code) => (typed(code) ? Number(manual[code]) : c.marked[code]);
  const total = ATT_CODES.reduce((s, k) => s + finalOf(k), 0);

  const save = () => {
    saveDaySummary(date, manual);
    notify(`Summary saved for ${fmtDate(date)}.`);
  };

  return (
    <>
      <Card title="Daily Attendance Summary" sub="Type how many trainees are in each code — no need to mark every person.">
        <div className="att-tools">
          <div style={{ minWidth: 170 }}>
            <label className="field-label">Date</label>
            <input className="input" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value || today)} />
          </div>
          {day.started ? (
            <div className="notice" style={{ margin: 0 }}>
              Attendance started by <strong>{day.startedBy}</strong> at{' '}
              {new Date(day.startedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
            </div>
          ) : (
            <button className="btn btn-primary" onClick={() => { startDay(date); notify(`Attendance started for ${fmtDate(date)}.`); }}>
              <Icon name="check" size={15} /> Start attendance for {date === today ? 'today' : fmtDate(date)}
            </button>
          )}
        </div>

        <div className="sum-tiles">
          {ATT_CODES.map((k) => (
            <div className="sum-tile" key={k}>
              <div className="sum-tile-code">{k}</div>
              <div className="sum-tile-n">{finalOf(k)}</div>
              <div className="sum-tile-l">{ATT_LABELS[k]}</div>
            </div>
          ))}
          <div className="sum-tile total">
            <div className="sum-tile-code">TOTAL</div>
            <div className="sum-tile-n">{total}</div>
            <div className="sum-tile-l">
              of {expected} in hostel{expected > total ? ` · ${expected - total} not counted` : ''}
            </div>
          </div>
        </div>

        <div className="table-wrap" style={{ marginTop: 14 }}>
          <table className="tbl">
            <thead>
              <tr>
                <th>Code</th>
                <th>Marked individually</th>
                <th>Type count</th>
                <th>Final</th>
              </tr>
            </thead>
            <tbody>
              {ATT_CODES.map((k) => (
                <tr key={k}>
                  <td><strong>{k}</strong> <span className="muted">{ATT_LABELS[k]}</span></td>
                  <td>{c.marked[k]}</td>
                  <td>
                    <input
                      className="input num-input"
                      type="number"
                      min="0"
                      inputMode="numeric"
                      value={manual[k] ?? ''}
                      placeholder={String(c.marked[k])}
                      onChange={(e) => setManual({ ...manual, [k]: e.target.value })}
                    />
                  </td>
                  <td><strong>{finalOf(k)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="qr-actions" style={{ justifyContent: 'flex-start', marginTop: 14 }}>
          <button className="btn btn-primary" onClick={save}><Icon name="check" size={15} /> Save summary</button>
          <button className="btn btn-ghost" onClick={() => setManual({ ...c.marked })}>Use marked counts</button>
          <button className="btn btn-ghost" onClick={() => setManual({})}>Clear typed counts</button>
        </div>
      </Card>
    </>
  );
}

/* ---------------- Tab 3: Hostel-Wise Daily Scan Completion Tracker ---------------- */
function HostelTracker() {
  const { db, saveAttendance, notify } = useStore();
  const today = todayStr();

  // Top Controls
  const [selectedHostel, setSelectedHostel] = useState(db.hostels[0]?.name || '');
  const [date, setDate] = useState(today);
  const [shift, setShift] = useState('A');
  const [mode, setMode] = useState('camera'); // 'camera' | 'manual'
  const [cameraActive, setCameraActive] = useState(false);
  const [manualQuery, setManualQuery] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [lastResult, setLastResult] = useState(null);
  const [viewType, setViewType] = useState(() => (typeof window !== 'undefined' && window.innerWidth < 768 ? 'card' : 'table'));

  const inputRef = useRef(null);

  useEffect(() => {
    if (!selectedHostel && db.hostels.length > 0) {
      setSelectedHostel(db.hostels[0].name);
    }
  }, [db.hostels, selectedHostel]);

  useEffect(() => {
    if (mode === 'manual' && inputRef.current) {
      inputRef.current.focus();
    }
  }, [mode]);

  // 1. Living Member Count: Trainees active with room in that hostel (includes temporary outing/leave)
  const livingMembers = db.trainees.filter(
    (t) =>
      (t.hostel === selectedHostel || t.hostelId === selectedHostel) &&
      ['ACTIVE', 'ON LEAVE', 'OUTING', 'TEMPORARY VACATE'].includes(t.hostelStatus) &&
      t.roomNo
  );

  // 2. Attendance matched
  const isScanned = (t) =>
    db.attendance.some(
      (a) =>
        a.date === date &&
        ((a.qrId && a.qrId === t.qrId) || (a.traineeId && a.traineeId === t.traineeId))
    );

  const scannedMembers = livingMembers.filter(isScanned);
  const notScannedMembers = livingMembers.filter((t) => !isScanned(t));

  const totalLiving = livingMembers.length;
  const scannedCount = scannedMembers.length;
  const notScannedCount = notScannedMembers.length;
  const completionPct = totalLiving === 0 ? 100 : Math.round((scannedCount / totalLiving) * 100);
  const isCompleted = totalLiving > 0 && scannedCount === totalLiving;

  // Process hostel-specific scan
  const handleHostelScan = async (qrOrId, method = 'QR_SCAN') => {
    let cleanInput = String(qrOrId || '').trim();
    const urlMatch = cleanInput.match(/#\/verify\/([A-Za-z0-9_-]+)/);
    if (urlMatch) cleanInput = urlMatch[1];
    cleanInput = cleanInput.toUpperCase();
    if (!cleanInput) return;

    setSubmitting(true);
    const timeStr = new Date().toLocaleTimeString('en-IN');

    // 1. Find trainee
    const trainee = db.trainees.find(
      (t) =>
        (t.traineeId && t.traineeId.toUpperCase() === cleanInput) ||
        (t.qrId && t.qrId.toUpperCase() === cleanInput) ||
        (t.hostelId && t.hostelId.toUpperCase() === cleanInput)
    );

    if (!trainee) {
      playBeep('error');
      setLastResult({
        ok: false,
        type: 'ERROR',
        message: `Invalid ID: "${cleanInput}". No trainee found.`,
        time: timeStr,
      });
      setSubmitting(false);
      return;
    }

    // 2. Check Hostel Mismatch
    const matchesHostel =
      (selectedHostel && trainee.hostel && trainee.hostel.toLowerCase() === selectedHostel.toLowerCase()) ||
      (selectedHostel && trainee.hostelId && trainee.hostelId.toLowerCase() === selectedHostel.toLowerCase());

    if (!matchesHostel) {
      playBeep('error');
      setLastResult({
        ok: false,
        type: 'ERROR',
        trainee,
        message: `Hostel Mismatch: Trainee "${trainee.name}" belongs to "${trainee.hostel || 'Unallocated'}", not "${selectedHostel}". Attendance rejected.`,
        time: timeStr,
      });
      setSubmitting(false);
      return;
    }

    // 3. Check Duplicate
    if (isScanned(trainee)) {
      playBeep('duplicate');
      setLastResult({
        ok: false,
        type: 'DUPLICATE',
        trainee,
        message: `Already Scanned: ${trainee.name} is already marked for today (${fmtDate(date)}).`,
        time: timeStr,
      });
      setSubmitting(false);
      return;
    }

    // 4. Record attendance
    try {
      await api('/api/attendance/hostel-scan', {
        method: 'POST',
        body: {
          qrOrId: cleanInput,
          hostel: selectedHostel,
          shift,
          date,
          method,
        },
      });
    } catch (e) {
      // Backend error fallback
    }

    saveAttendance(trainee.traineeId || trainee.qrId, date, shift, {
      qrId: trainee.qrId,
      traineeId: trainee.traineeId || '',
      hostel: selectedHostel,
      roomNo: trainee.roomNo,
      shift,
    });

    playBeep('success');
    setLastResult({
      ok: true,
      type: 'SUCCESS',
      trainee,
      message: `✓ Attendance Recorded: ${trainee.name} (Room ${trainee.roomNo}) marked for ${getShiftLabel(shift)}`,
      time: timeStr,
    });
    setSubmitting(false);
    if (mode === 'manual' && inputRef.current) {
      inputRef.current.focus();
    }
  };

  const handleManualSubmit = (e) => {
    e.preventDefault();
    if (!manualQuery.trim()) return;
    handleHostelScan(manualQuery.trim(), 'MANUAL_ENTRY');
    setManualQuery('');
  };

  return (
    <>
      {/* Top Controls: Hostel dropdown, Date selector (DD/MM/YYYY), Shift */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="attendance-toolbar">
          <div className="attendance-filters">
            <div className="attendance-filter-group">
              <label className="field-label" style={{ fontWeight: 600 }}>Select Hostel *</label>
              <select
                className="input"
                style={{ fontWeight: 600 }}
                value={selectedHostel}
                onChange={(e) => setSelectedHostel(e.target.value)}
              >
                {db.hostels.map((h) => (
                  <option key={h.id || h.name} value={h.name}>
                    {h.name} ({h.rooms?.length || 0} rooms)
                  </option>
                ))}
              </select>
            </div>

            <div className="attendance-filter-group">
              <label className="field-label" style={{ fontWeight: 600 }}>
                Attendance Date ({fmtDate(date)})
              </label>
              <input
                className="input"
                type="date"
                value={date}
                max={today}
                onChange={(e) => setDate(e.target.value || today)}
              />
            </div>

            <div className="attendance-filter-group attendance-shift-group">
              <label className="field-label" style={{ fontWeight: 600 }}>Shift</label>
              <div className="seg-wrap">
                {SHIFT_OPTIONS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`seg-btn ${shift === s.id ? 'on' : ''}`}
                    onClick={() => setShift(s.id)}
                  >
                    {s.short}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="scan-mode-btns">
            <button
              className={`btn ${mode === 'camera' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => { setMode('camera'); setCameraActive(true); }}
            >
              <Icon name="camera" size={16} /> Mode 1: Camera Scanner
            </button>
            <button
              className={`btn ${mode === 'manual' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => { setMode('manual'); setCameraActive(false); }}
            >
              <Icon name="scan" size={16} /> Mode 2: Scanner Gun / ID
            </button>
          </div>
        </div>
      </div>

      {/* 4 Summary Cards */}
      <div className="kpi-grid" style={{ marginBottom: 16 }}>
        <div className="card kpi-card">
          <div className="kpi-label">Total Living Members</div>
          <div className="kpi-value">{totalLiving}</div>
          <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>Active in {selectedHostel}</div>
        </div>
        <div className="card kpi-card" style={{ borderLeft: '4px solid #16a34a' }}>
          <div className="kpi-label" style={{ color: '#16a34a' }}>Successfully Scanned</div>
          <div className="kpi-value" style={{ color: '#16a34a' }}>{scannedCount}</div>
          <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>Present on {fmtDate(date)}</div>
        </div>
        <div className="card kpi-card" style={{ borderLeft: '4px solid #ea580c' }}>
          <div className="kpi-label" style={{ color: '#ea580c' }}>Not Yet Scanned</div>
          <div className="kpi-value" style={{ color: '#ea580c' }}>{notScannedCount}</div>
          <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>Pending check-in</div>
        </div>
        <div className="card kpi-card" style={{ borderLeft: '4px solid #7c3aed' }}>
          <div className="kpi-label" style={{ color: '#7c3aed' }}>Completion %</div>
          <div className="kpi-value" style={{ color: '#7c3aed' }}>{completionPct}%</div>
          <div style={{ background: '#e2e8f0', borderRadius: 4, height: 6, marginTop: 6, overflow: 'hidden' }}>
            <div style={{ background: completionPct === 100 ? '#16a34a' : 'var(--primary, #7c3aed)', height: '100%', width: `${completionPct}%`, transition: 'width 0.3s' }} />
          </div>
        </div>
      </div>

      {/* 100% Completion Banner */}
      {isCompleted && (
        <div
          className="card"
          style={{
            marginBottom: 16,
            background: 'linear-gradient(135deg, rgba(22, 163, 74, 0.12), rgba(22, 163, 74, 0.04))',
            borderColor: '#16a34a',
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            padding: 16,
          }}
        >
          <div style={{ background: '#16a34a', color: '#fff', borderRadius: '50%', width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="check" size={22} />
          </div>
          <div>
            <div style={{ fontSize: 18, fontWeight: 700, color: '#15803d' }}>
              Hostel Daily Attendance Completed
            </div>
            <div style={{ fontSize: 13, color: '#166534', marginTop: 2 }}>
              All {totalLiving} living members of <strong>{selectedHostel}</strong> have been successfully scanned and marked present for {fmtDate(date)}.
            </div>
          </div>
        </div>
      )}

      {/* Scanner & Feedback Row */}
      <div className="grid-2" style={{ marginBottom: 16 }}>
        <Card title={`Hostel Scanner — ${selectedHostel}`}>
          {mode === 'camera' ? (
            <div>
              <div style={{ marginBottom: 12 }}>
                {!cameraActive ? (
                  <button className="btn btn-primary btn-block" onClick={() => setCameraActive(true)}>
                    <Icon name="camera" size={16} /> Start Camera Scanner
                  </button>
                ) : (
                  <QrScanner
                    onScan={(text) => handleHostelScan(text, 'QR_SCAN')}
                    onClose={() => setCameraActive(false)}
                  />
                )}
              </div>
              <p className="muted" style={{ fontSize: 13, margin: 0 }}>
                💡 Position the trainee ID card QR code in front of the camera. The scanner ensures the trainee belongs to <strong>{selectedHostel}</strong> and flags any mismatch.
              </p>
            </div>
          ) : (
            <form onSubmit={handleManualSubmit}>
              <label className="field-label">Trainee ID / QR ID (Barcode Gun or Manual Entry)</label>
              <div className="scan-row" style={{ marginTop: 6 }}>
                <input
                  ref={inputRef}
                  className="input"
                  value={manualQuery}
                  onChange={(e) => setManualQuery(e.target.value)}
                  disabled={submitting}
                  autoFocus
                />
                <button className="btn btn-primary" type="submit" disabled={submitting || !manualQuery.trim()}>
                  {submitting ? 'Marking…' : 'Submit'}
                </button>
              </div>
              <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
                ⚡ Auto-refocus is active. Scans are immediately verified against {selectedHostel} living residents.
              </p>
            </form>
          )}

          {/* Flash Feedback */}
          {lastResult && (
            <div
              style={{
                marginTop: 14,
                padding: 12,
                borderRadius: 8,
                border: '1px solid',
                borderColor:
                  lastResult.type === 'SUCCESS' ? '#16a34a' : lastResult.type === 'DUPLICATE' ? '#ea580c' : '#dc2626',
                background:
                  lastResult.type === 'SUCCESS'
                    ? 'rgba(22, 163, 74, 0.08)'
                    : lastResult.type === 'DUPLICATE'
                    ? 'rgba(234, 88, 12, 0.08)'
                    : 'rgba(220, 38, 38, 0.08)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 14 }}>{lastResult.trainee?.name || 'Scan Result'}</strong>
                <span style={{ fontSize: 11, color: '#64748b' }}>{lastResult.time}</span>
              </div>
              <div style={{ fontSize: 13, marginTop: 2 }}>{lastResult.message}</div>
            </div>
          )}
        </Card>

        {/* Members Not Yet Scanned Live Table */}
        <Card
          title={`Members Not Yet Scanned (${notScannedCount} remaining)`}
          action={
            notScannedCount > 0 ? (
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className={`btn btn-xs ${viewType === 'card' ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setViewType('card')}
                  title="Card View (optimized for mobile)"
                >
                  Cards
                </button>
                <button
                  type="button"
                  className={`btn btn-xs ${viewType === 'table' ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setViewType('table')}
                  title="Table View"
                >
                  Table
                </button>
              </div>
            ) : null
          }
          noPad
        >
          {notScannedCount === 0 ? (
            <div style={{ padding: '24px 16px', textAlign: 'center', color: '#16a34a', fontWeight: 600 }}>
              ✓ All living members of this hostel have been successfully scanned!
            </div>
          ) : viewType === 'card' ? (
            <div className="mobile-member-list">
              {notScannedMembers.map((t, idx) => (
                <div key={t.traineeId || t.qrId || idx} className="mobile-member-card">
                  <div className="mm-head">
                    <div className="mm-title">
                      <span className="mm-sno">#{idx + 1}</span>
                      <strong>{t.name}</strong>
                    </div>
                    <span className="chip chip-orange" style={{ fontSize: 11 }}>Not Scanned</span>
                  </div>
                  <div className="mm-body">
                    <div className="mm-field"><span className="muted">Trainee ID:</span> <strong>{t.traineeId || '—'}</strong></div>
                    <div className="mm-field"><span className="muted">QR ID:</span> {t.qrId || '—'}</div>
                    <div className="mm-field"><span className="muted">Room:</span> <strong>Room {t.roomNo}</strong></div>
                    <div className="mm-field"><span className="muted">Hostel:</span> {t.hostel || selectedHostel}</div>
                    {t.qualification && <div className="mm-field" style={{ gridColumn: 'span 2' }}><span className="muted">Dept:</span> {t.qualification}</div>}
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs btn-block"
                    style={{ marginTop: 10, borderColor: 'var(--purple-300)' }}
                    onClick={() => handleHostelScan(t.traineeId || t.qrId, 'MANUAL_ENTRY')}
                    disabled={submitting}
                  >
                    <Icon name="check" size={13} /> Quick Mark Present
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <Table
              headers={['S.No', 'Trainee Name', 'Trainee ID', 'QR ID', 'Hostel Name', 'Room Number', 'Department', 'Attendance Status']}
              empty="✓ All living members of this hostel have been successfully scanned!"
              rows={notScannedMembers.map((t, idx) => [
                idx + 1,
                <strong>{t.name}</strong>,
                t.traineeId || '—',
                t.qrId || '—',
                t.hostel,
                `Room ${t.roomNo}`,
                t.qualification || '—',
                <span className="chip chip-orange">Not Yet Scanned</span>,
              ])}
            />
          )}
        </Card>
      </div>
    </>
  );
}

function MarkedStatusBadge({ status }) {
  const s = String(status || '').trim();
  if (s === 'Present') {
    return <span className="badge badge-green" style={{ fontWeight: 700 }}>Present</span>;
  }
  if (s === 'Week Off') {
    return (
      <span className="badge" style={{ background: '#DBEAFE', color: '#1D4ED8', fontWeight: 700 }}>
        Week Off
      </span>
    );
  }
  if (s === 'Leave') {
    return <span className="badge badge-amber" style={{ fontWeight: 700 }}>Leave</span>;
  }
  if (s === 'Absent') {
    return <span className="badge badge-red" style={{ fontWeight: 700 }}>Absent</span>;
  }
  return <span className="badge badge-gray">{s || 'Not Marked'}</span>;
}

/* ---------------- Side-by-Side Marked vs Not Marked Attendance Board ---------------- */
function DailyAttendanceBoard() {
  const { db, refreshState, canTraineeSub, navigate } = useStore();
  const today = todayStr();
  const [date, setDate] = useState(today);
  const [hostel, setHostel] = useState('');
  const [shift, setShift] = useState('');
  const [q, setQ] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const canViewProfile = canTraineeSub('all');

  const split = useMemo(
    () => buildDailyAttendanceSplit(db, { date, hostel, shift, q }),
    [db, date, hostel, shift, q]
  );

  const { markedList, notMarkedList, summary } = split;
  const pct =
    summary.totalEligibleTrainees > 0
      ? Math.round((summary.markedCount / summary.totalEligibleTrainees) * 100)
      : 0;

  const filtersModified = Boolean(hostel || shift || q.trim() || date !== today);

  const handleRefresh = async () => {
    if (refreshing || !refreshState) return;
    setRefreshing(true);
    try {
      await refreshState();
    } finally {
      setRefreshing(false);
    }
  };

  const resetFilters = () => {
    setDate(today);
    setHostel('');
    setShift('');
    setQ('');
  };

  return (
    <>
      {/* Common Filters */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-body" style={{ padding: '14px 18px' }}>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div style={{ minWidth: 155, flex: '1 1 155px' }}>
              <label className="field-label">Attendance Date</label>
              <input
                className="input"
                type="date"
                value={date}
                max={today}
                onChange={(e) => setDate(e.target.value || today)}
              />
            </div>

            <div style={{ minWidth: 185, flex: '1.2 1 185px' }}>
              <label className="field-label">Hostel</label>
              <select className="input" value={hostel} onChange={(e) => setHostel(e.target.value)}>
                <option value="">All Hostels</option>
                {(db.hostels || []).map((h) => (
                  <option key={h.id || h.name} value={h.name}>
                    {h.name}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ minWidth: 155, flex: '1 1 155px' }}>
              <label className="field-label">Shift</label>
              <select className="input" value={shift} onChange={(e) => setShift(e.target.value)}>
                <option value="">All Shifts</option>
                {ATTENDANCE_SHIFT_FILTERS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ minWidth: 210, flex: '1.4 1 210px' }}>
              <label className="field-label">Search Trainee</label>
              <input
                className="input"
                type="search"
                placeholder="Search by Trainee ID or Name…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              {filtersModified && (
                <button type="button" className="btn btn-ghost" onClick={resetFilters} style={{ height: 39 }}>
                  <Icon name="x" size={14} /> Reset
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost"
                onClick={handleRefresh}
                disabled={refreshing}
                style={{ height: 39 }}
                title="Refresh latest QR attendance submissions"
              >
                {refreshing ? 'Refreshing…' : 'Refresh'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Summary Counts */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: 14,
          marginBottom: 16,
        }}
      >
        <div className="card kpi-card" style={{ borderLeft: '4px solid var(--purple-600, #6D28D9)' }}>
          <div className="kpi-label">Total Eligible Trainees</div>
          <div className="kpi-value" style={{ color: 'var(--purple-800, #4C1D95)' }}>
            {summary.totalEligibleTrainees}
          </div>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
            {hostel || 'All Hostels'} · {fmtDate(date)}
          </div>
        </div>

        <div className="card kpi-card" style={{ borderLeft: '4px solid #16A34A' }}>
          <div className="kpi-label" style={{ color: '#15803D' }}>Attendance Marked</div>
          <div className="kpi-value" style={{ color: '#16A34A' }}>
            {summary.markedCount}
          </div>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
            Present: {summary.presentCount} · Week Off: {summary.weekOffCount} · Leave: {summary.leaveCount}
          </div>
        </div>

        <div className="card kpi-card" style={{ borderLeft: '4px solid #EA580C' }}>
          <div className="kpi-label" style={{ color: '#C2410C' }}>Attendance Not Marked</div>
          <div className="kpi-value" style={{ color: '#EA580C' }}>
            {summary.notMarkedCount}
          </div>
          <div style={{ background: '#E2E8F0', borderRadius: 4, height: 6, marginTop: 8, overflow: 'hidden' }}>
            <div
              style={{
                background: pct === 100 ? '#16A34A' : '#7C3AED',
                height: '100%',
                width: `${pct}%`,
                transition: 'width 0.3s ease',
              }}
            />
          </div>
        </div>
      </div>

      {/* Two Side-by-Side Lists (2 Columns on Desktop, Stacked on Mobile) */}
      <div className="grid-2" style={{ alignItems: 'start' }}>
        {/* LEFT SIDE: Attendance Marked */}
        <Card
          title="Attendance Marked"
          sub={`Submitted attendance for ${fmtDate(date)}`}
          action={
            <span
              className="chip"
              style={{ background: '#DCFCE7', color: '#15803D', fontWeight: 800 }}
            >
              {markedList.length} Marked
            </span>
          }
          noPad
        >
          <div className="table-wrap" style={{ maxHeight: 520, overflowY: 'auto' }}>
            {markedList.length === 0 ? (
              <div className="empty-state">
                No attendance submissions found for {fmtDate(date)} with the selected filters.
              </div>
            ) : (
              <table className="tbl">
                <thead style={{ position: 'sticky', top: 0, background: '#fff', zIndex: 2 }}>
                  <tr>
                    <th>Trainee ID</th>
                    <th>Trainee Name</th>
                    <th>Hostel Name</th>
                    <th>Room Number</th>
                    <th>Selected Shift</th>
                    <th>Attendance Status</th>
                    <th>Submission Time</th>
                  </tr>
                </thead>
                <tbody>
                  {markedList.map((rec) => (
                    <tr key={rec.key}>
                      <td>
                        {canViewProfile && rec.traineeId && rec.traineeId !== '—' ? (
                          <a className="link" onClick={() => navigate('trainee-profile', { id: rec.traineeId })}>
                            {rec.traineeId}
                          </a>
                        ) : (
                          <strong>{rec.traineeId}</strong>
                        )}
                      </td>
                      <td>{rec.traineeName}</td>
                      <td>{rec.hostelName}</td>
                      <td>{rec.roomNo}</td>
                      <td><strong>{rec.shiftLabel}</strong></td>
                      <td><MarkedStatusBadge status={rec.attendanceStatus} /></td>
                      <td className="muted" style={{ whiteSpace: 'nowrap' }}>{rec.submissionTime}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>

        {/* RIGHT SIDE: Attendance Not Marked */}
        <Card
          title="Attendance Not Marked"
          sub={`Eligible trainees pending submission on ${fmtDate(date)}`}
          action={
            <span
              className="chip"
              style={{
                background: notMarkedList.length === 0 ? '#DCFCE7' : '#FFEDD5',
                color: notMarkedList.length === 0 ? '#15803D' : '#C2410C',
                fontWeight: 800,
              }}
            >
              {notMarkedList.length} Not Marked
            </span>
          }
          noPad
        >
          <div className="table-wrap" style={{ maxHeight: 520, overflowY: 'auto' }}>
            {notMarkedList.length === 0 ? (
              <div className="empty-state" style={{ color: summary.markedCount > 0 ? '#16A34A' : undefined, fontWeight: summary.markedCount > 0 ? 600 : undefined }}>
                {summary.totalEligibleTrainees === 0
                  ? 'No eligible trainees match the selected filters.'
                  : 'All matching eligible trainees have marked attendance for this date.'}
              </div>
            ) : (
              <table className="tbl">
                <thead style={{ position: 'sticky', top: 0, background: '#fff', zIndex: 2 }}>
                  <tr>
                    <th>Trainee ID</th>
                    <th>Trainee Name</th>
                    <th>Hostel Name</th>
                    <th>Room Number</th>
                    <th>Assigned Shift</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {notMarkedList.map((rec) => (
                    <tr key={rec.key}>
                      <td>
                        {canViewProfile && rec.traineeId && rec.traineeId !== '—' ? (
                          <a className="link" onClick={() => navigate('trainee-profile', { id: rec.traineeId })}>
                            {rec.traineeId}
                          </a>
                        ) : (
                          <strong>{rec.traineeId}</strong>
                        )}
                      </td>
                      <td>{rec.traineeName}</td>
                      <td>{rec.hostelName}</td>
                      <td>{rec.roomNo}</td>
                      <td className="muted">{rec.assignedShift}</td>
                      <td><MarkedStatusBadge status={rec.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>
      </div>
    </>
  );
}

export default function Attendance() {
  const { route } = useStore();
  const [tab, setTab] = useState(route.params.tab || 'live');
  return (
    <>
      <QrSelfServiceCard
        title="Trainee Daily Attendance QR Code"
        description="Display or print this QR code at the hostel entrance. Trainees scan with their mobile camera, confirm their Trainee ID & Name, and select one of the 7 shifts."
        hashRoute="#/qr/attendance"
        filename="hostel-attendance-qr.png"
      />
      <div className="tabbar">
        <button className={`tab ${tab === 'live' ? 'active' : ''}`} onClick={() => setTab('live')}>
          <Icon name="users" size={15} /> Marked vs Not Marked Lists
        </button>
        <button className={`tab ${tab === 'hostel-tracker' ? 'active' : ''}`} onClick={() => setTab('hostel-tracker')}>
          <Icon name="building" size={15} /> Hostel Daily Scan Tracker
        </button>
        <button className={`tab ${tab === 'scan' ? 'active' : ''}`} onClick={() => setTab('scan')}>
          <Icon name="scan" size={15} /> High-Volume Attendance
        </button>
        <button className={`tab ${tab === 'summary' ? 'active' : ''}`} onClick={() => setTab('summary')}>
          <Icon name="bar" size={15} /> Daily Summary
        </button>
      </div>
      <ErrorBoundary fallbackTitle="Attendance Tab View Error">
        {tab === 'live' ? (
          <DailyAttendanceBoard />
        ) : tab === 'hostel-tracker' ? (
          <HostelTracker />
        ) : tab === 'scan' ? (
          <Scan />
        ) : (
          <Summary />
        )}
      </ErrorBoundary>
    </>
  );
}
