import { useEffect, useState } from 'react';
import { api } from '../utils/api.js';
import { applyTheme } from '../utils/theme.js';
import { DEFAULT_CONFIG, withDefaults } from '../data/defaults.js';
import { COMPLAINT_CATEGORIES } from '../data/constants.js';
import { currentTimeStr, fmtDate, todayStr } from '../utils/dates.js';
import { resizeImage } from '../utils/image.js';
import { Icon } from '../components/ui.jsx';

const ATTENDANCE_SHIFTS = [
  { value: 'A', label: 'A' },
  { value: 'B', label: 'B' },
  { value: 'C', label: 'C' },
  { value: 'WO', label: 'Week Off' },
  { value: 'L', label: 'Leave' },
  { value: 'G', label: 'G' },
  { value: '12HRS', label: '12 Hours' },
];

const MODE_META = {
  leave: {
    title: 'Hostel Leave Self-Service',
    subtitle: 'Record your Leave Out or Leave In entry.',
    icon: 'calendarX',
  },
  outing: {
    title: 'Hostel Outing Self-Service',
    subtitle: 'Record your Outing Out or Outing In entry.',
    icon: 'arrowBox',
  },
  complaint: {
    title: 'Hostel Complaint Self-Service',
    subtitle: 'Submit a hostel maintenance or facility complaint.',
    icon: 'message',
  },
  attendance: {
    title: 'Hostel Daily Attendance',
    subtitle: 'Enter your Trainee ID, confirm your name, and select your shift.',
    icon: 'checkSquare',
  },
};

export default function PublicQrSelfService({ mode = 'leave' }) {
  const meta = MODE_META[mode] || MODE_META.leave;
  const [cfg, setCfg] = useState(DEFAULT_CONFIG);
  const [step, setStep] = useState('lookup'); // lookup | confirm | form | done
  const [traineeIdInput, setTraineeIdInput] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Step 1 -> Step 2 (ONLY traineeName + short-lived lookupToken)
  const [lookupData, setLookupData] = useState(null); // { traineeName, lookupToken }

  // Step 2 -> Step 3 (confirmed trainee & confirmToken)
  const [confirmed, setConfirmed] = useState(null); // { confirmToken, trainee, activeLeave, activeOuting }

  // Leave / Outing action: 'OUT' | 'IN'
  const [action, setAction] = useState('OUT');

  // Form states
  const [leaveOut, setLeaveOut] = useState({
    roomNo: '',
    outDate: todayStr(),
    outTime: currentTimeStr(),
    expectedReturnDate: todayStr(),
    expectedReturnTime: '18:00',
    leaveType: 'Casual Leave',
    reason: '',
    remarks: '',
  });
  const [leaveIn, setLeaveIn] = useState({
    inDate: todayStr(),
    inTime: currentTimeStr(),
    remarks: '',
  });

  const [outingOut, setOutingOut] = useState({
    roomNo: '',
    outDate: todayStr(),
    outTime: currentTimeStr(),
    expectedReturnTime: '20:00',
    reason: '',
    remarks: '',
  });
  const [outingIn, setOutingIn] = useState({
    inDate: todayStr(),
    inTime: currentTimeStr(),
    remarks: '',
  });

  const [complaint, setComplaint] = useState({
    category: COMPLAINT_CATEGORIES[0] || 'Electrical',
    description: '',
    date: todayStr(),
    attachment: '',
    attachmentName: '',
  });

  // Shift MUST start unselected so the trainee explicitly chooses one of the 7 options
  const [attendanceShift, setAttendanceShift] = useState('');

  const [submitResult, setSubmitResult] = useState(null);

  useEffect(() => {
    api('/api/public', { auth: false })
      .then((p) => {
        const c = withDefaults(p);
        setCfg(c);
        applyTheme(c.theme);
      })
      .catch(() => {});
  }, []);

  const resetToLookup = () => {
    setStep('lookup');
    setLookupData(null);
    setConfirmed(null);
    setErrorMsg('');
    setSubmitResult(null);
    setAttendanceShift('');
  };

  const handleLookupSubmit = async (e) => {
    e.preventDefault();
    if (lookupBusy) return;
    const cleanId = traineeIdInput.trim();
    if (!cleanId) {
      setErrorMsg('Please enter your Trainee ID.');
      return;
    }

    setLookupBusy(true);
    setErrorMsg('');
    try {
      const res = await api('/api/public/qr/lookup', {
        method: 'POST',
        body: { traineeId: cleanId, formType: mode },
        auth: false,
      });
      setLookupData({ traineeName: res.traineeName, lookupToken: res.lookupToken });
      setStep('confirm');
    } catch (err) {
      setErrorMsg(err.message || 'Invalid Trainee ID. Please check and try again.');
    } finally {
      setLookupBusy(false);
    }
  };

  const handleConfirmName = async () => {
    if (confirmBusy || !lookupData?.lookupToken) return;
    setConfirmBusy(true);
    setErrorMsg('');
    try {
      const res = await api('/api/public/qr/confirm', {
        method: 'POST',
        body: { lookupToken: lookupData.lookupToken, formType: mode },
        auth: false,
      });
      setConfirmed(res);
      const prefillRoom = res.trainee?.roomNo || '';
      setLeaveOut((p) => ({ ...p, roomNo: prefillRoom, outDate: todayStr(), outTime: currentTimeStr() }));
      setLeaveIn((p) => ({ ...p, inDate: todayStr(), inTime: currentTimeStr() }));
      setOutingOut((p) => ({ ...p, roomNo: prefillRoom, outDate: todayStr(), outTime: currentTimeStr() }));
      setOutingIn((p) => ({ ...p, inDate: todayStr(), inTime: currentTimeStr() }));
      setComplaint((p) => ({ ...p, date: todayStr() }));

      if (mode === 'leave') {
        setAction(res.activeLeave ? 'IN' : 'OUT');
      } else if (mode === 'outing') {
        setAction(res.activeOuting ? 'IN' : 'OUT');
      }
      setStep('form');
    } catch (err) {
      setErrorMsg(err.message || 'Could not confirm your session. Please try again.');
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleLeaveSubmit = async (e) => {
    e.preventDefault();
    if (submitting || !confirmed?.confirmToken) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      const payload =
        action === 'OUT'
          ? { confirmToken: confirmed.confirmToken, action: 'OUT', ...leaveOut }
          : { confirmToken: confirmed.confirmToken, action: 'IN', ...leaveIn };
      const res = await api('/api/public/qr/leave', {
        method: 'POST',
        body: payload,
        auth: false,
      });
      setSubmitResult(res);
      setStep('done');
    } catch (err) {
      setErrorMsg(err.message || 'Failed to submit Leave form.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOutingSubmit = async (e) => {
    e.preventDefault();
    if (submitting || !confirmed?.confirmToken) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      const payload =
        action === 'OUT'
          ? { confirmToken: confirmed.confirmToken, action: 'OUT', ...outingOut }
          : { confirmToken: confirmed.confirmToken, action: 'IN', ...outingIn };
      const res = await api('/api/public/qr/outing', {
        method: 'POST',
        body: payload,
        auth: false,
      });
      setSubmitResult(res);
      setStep('done');
    } catch (err) {
      setErrorMsg(err.message || 'Failed to submit Outing form.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAttachmentChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setErrorMsg('Please select an attachment smaller than 4 MB.');
      return;
    }
    setErrorMsg('');
    try {
      if (file.type.startsWith('image/')) {
        const resized = await resizeImage(file, 900, 0.8);
        setComplaint((p) => ({ ...p, attachment: resized, attachmentName: file.name }));
      } else {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          if (result.length > 2000000) {
            setErrorMsg('Encoded attachment exceeds 1.5 MB limit.');
            return;
          }
          setComplaint((p) => ({ ...p, attachment: result, attachmentName: file.name }));
        };
        reader.readAsDataURL(file);
      }
    } catch {
      setErrorMsg('Unable to read attachment file.');
    }
  };

  const handleComplaintSubmit = async (e) => {
    e.preventDefault();
    if (submitting || !confirmed?.confirmToken) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await api('/api/public/qr/complaint', {
        method: 'POST',
        body: { confirmToken: confirmed.confirmToken, ...complaint },
        auth: false,
      });
      setSubmitResult(res);
      setStep('done');
    } catch (err) {
      setErrorMsg(err.message || 'Failed to submit complaint.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAttendanceSubmit = async (e) => {
    e.preventDefault();
    if (submitting || !confirmed?.confirmToken) return;
    if (!attendanceShift) {
      setErrorMsg('Please select your shift before submitting attendance.');
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await api('/api/public/qr/attendance', {
        method: 'POST',
        body: { confirmToken: confirmed.confirmToken, shift: attendanceShift },
        auth: false,
      });
      setSubmitResult(res);
      setStep('done');
    } catch (err) {
      setErrorMsg(err.message || 'Failed to submit attendance.');
    } finally {
      setSubmitting(false);
    }
  };

  const t = confirmed?.trainee;

  return (
    <div className="public-wrap">
      <div className="card public-card" style={{ maxWidth: 560, width: '100%' }}>
        <div className="login-brand" style={{ padding: '18px 20px 10px' }}>
          <div className="brand-mark">
            <img src={cfg.logo || '/favicon.png'} alt="App Logo" className="brand-logo" />
          </div>
          <div>
            <div className="brand-title">{cfg.appName}</div>
            <div className="brand-sub">{meta.title}</div>
          </div>
        </div>

        <div className="card-body" style={{ paddingTop: 8 }}>
          <p className="muted" style={{ margin: '0 0 16px', fontSize: 13 }}>{meta.subtitle}</p>

          {errorMsg && (
            <div className="notice" style={{ marginBottom: 14, color: 'var(--red, #dc2626)', background: '#fef2f2', borderColor: '#fecaca' }}>
              {errorMsg}
            </div>
          )}

          {/* STEP 1: Enter Trainee ID */}
          {step === 'lookup' && (
            <form onSubmit={handleLookupSubmit}>
              <label className="field-label">Trainee ID *</label>
              <input
                className="input"
                value={traineeIdInput}
                onChange={(e) => {
                  setTraineeIdInput(e.target.value);
                  if (errorMsg) setErrorMsg('');
                }}
                autoCapitalize="characters"
                autoComplete="off"
                autoFocus
                required
              />
              <p className="muted" style={{ fontSize: 12, margin: '8px 0 16px' }}>
                Enter your official Trainee ID to load and confirm your name.
              </p>
              <button className="btn btn-primary btn-block" type="submit" disabled={lookupBusy}>
                {lookupBusy ? 'Checking Trainee ID…' : 'Continue'}
              </button>
            </form>
          )}

          {/* STEP 2: Display ONLY Trainee Name & Ask Confirmation */}
          {step === 'confirm' && lookupData && (
            <div>
              <div style={{ background: '#f5f3ff', border: '1.5px solid #ddd6fe', borderRadius: 10, padding: '16px', textAlign: 'center', marginBottom: 16 }}>
                <div className="muted" style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 700 }}>
                  Trainee Name
                </div>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#2e1065', marginTop: 6 }}>
                  {lookupData.traineeName}
                </div>
                <div style={{ fontSize: 14, fontWeight: 600, color: '#4c1d95', marginTop: 10 }}>
                  Is this your name?
                </div>
              </div>
              <p className="muted" style={{ fontSize: 12, margin: '0 0 16px' }}>
                Confirming your name links this form submission to your hostel record.
              </p>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ flex: 1, justifyContent: 'center' }}
                  onClick={resetToLookup}
                  disabled={confirmBusy}
                >
                  Go Back
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ flex: 2, justifyContent: 'center' }}
                  onClick={handleConfirmName}
                  disabled={confirmBusy}
                >
                  {confirmBusy ? 'Opening Form…' : 'Confirm'}
                </button>
              </div>
            </div>
          )}

          {/* STEP 3A: Leave IN / OUT Form */}
          {step === 'form' && mode === 'leave' && t && (
            <form onSubmit={handleLeaveSubmit}>
              <div className="tabbar" style={{ marginBottom: 14 }}>
                <button
                  type="button"
                  className={`tab ${action === 'OUT' ? 'active' : ''}`}
                  onClick={() => { setAction('OUT'); setErrorMsg(''); }}
                >
                  Leave Out
                </button>
                <button
                  type="button"
                  className={`tab ${action === 'IN' ? 'active' : ''}`}
                  onClick={() => { setAction('IN'); setErrorMsg(''); }}
                >
                  Leave In
                </button>
              </div>

              <div className="two-col" style={{ marginBottom: 12 }}>
                <div>
                  <label className="field-label">Trainee ID</label>
                  <input className="input" value={t.traineeId} readOnly disabled />
                </div>
                <div>
                  <label className="field-label">Trainee Name</label>
                  <input className="input" value={t.traineeName} readOnly disabled />
                </div>
              </div>

              {action === 'OUT' ? (
                <>
                  {confirmed.activeLeave && (
                    <div className="notice" style={{ marginBottom: 12, background: '#fffbeb', borderColor: '#fde68a', color: '#92400e' }}>
                      You already have an active Leave Out ({confirmed.activeLeave.id} on {fmtDate(confirmed.activeLeave.outDate)} {confirmed.activeLeave.outTime}). Please switch to <strong>Leave In</strong> to record your return.
                    </div>
                  )}
                  <div className="two-col">
                    <div>
                      <label className="field-label">Room Number</label>
                      <input
                        className="input"
                        value={leaveOut.roomNo}
                        readOnly={Boolean(t.roomNo)}
                        disabled={Boolean(t.roomNo)}
                        onChange={(e) => setLeaveOut({ ...leaveOut, roomNo: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className="field-label">Leave Type *</label>
                      <select
                        className="input"
                        value={leaveOut.leaveType}
                        onChange={(e) => setLeaveOut({ ...leaveOut, leaveType: e.target.value })}
                      >
                        <option value="Casual Leave">Casual Leave</option>
                        <option value="Sick Leave">Sick Leave</option>
                        <option value="Emergency Leave">Emergency Leave</option>
                      </select>
                    </div>
                  </div>
                  <div className="two-col" style={{ marginTop: 12 }}>
                    <div>
                      <label className="field-label">Leave Date *</label>
                      <input
                        className="input"
                        type="date"
                        value={leaveOut.outDate}
                        onChange={(e) => setLeaveOut({ ...leaveOut, outDate: e.target.value })}
                        required
                      />
                    </div>
                    <div>
                      <label className="field-label">Leave Time *</label>
                      <input
                        className="input"
                        type="time"
                        value={leaveOut.outTime}
                        onChange={(e) => setLeaveOut({ ...leaveOut, outTime: e.target.value })}
                        required
                      />
                    </div>
                  </div>
                  <div className="two-col" style={{ marginTop: 12 }}>
                    <div>
                      <label className="field-label">Expected Return Date *</label>
                      <input
                        className="input"
                        type="date"
                        min={leaveOut.outDate}
                        value={leaveOut.expectedReturnDate}
                        onChange={(e) => setLeaveOut({ ...leaveOut, expectedReturnDate: e.target.value })}
                        required
                      />
                    </div>
                    <div>
                      <label className="field-label">Expected Return Time *</label>
                      <input
                        className="input"
                        type="time"
                        value={leaveOut.expectedReturnTime}
                        onChange={(e) => setLeaveOut({ ...leaveOut, expectedReturnTime: e.target.value })}
                        required
                      />
                    </div>
                  </div>
                  <label className="field-label" style={{ marginTop: 12 }}>Reason for Leave *</label>
                  <input
                    className="input"
                    value={leaveOut.reason}
                    onChange={(e) => setLeaveOut({ ...leaveOut, reason: e.target.value })}
                    required
                  />
                  <label className="field-label" style={{ marginTop: 12 }}>Remarks (Optional)</label>
                  <input
                    className="input"
                    value={leaveOut.remarks}
                    onChange={(e) => setLeaveOut({ ...leaveOut, remarks: e.target.value })}
                  />
                </>
              ) : (
                <>
                  {confirmed.activeLeave ? (
                    <div style={{ background: '#f5f3ff', border: '1px solid #ddd6fe', borderRadius: 8, padding: '10px 12px', fontSize: 13, marginBottom: 12 }}>
                      <div><strong>Active Leave:</strong> {confirmed.activeLeave.id}</div>
                      <div><strong>Departed:</strong> {fmtDate(confirmed.activeLeave.outDate)} at {confirmed.activeLeave.outTime}</div>
                      <div><strong>Reason:</strong> {confirmed.activeLeave.reason || '—'}</div>
                    </div>
                  ) : (
                    <div className="notice" style={{ marginBottom: 12, background: '#fef2f2', borderColor: '#fecaca', color: '#991b1b' }}>
                      No active Leave Out record found. You must submit Leave Out before submitting Leave In.
                    </div>
                  )}
                  <div className="two-col">
                    <div>
                      <label className="field-label">Actual Return Date *</label>
                      <input
                        className="input"
                        type="date"
                        min={confirmed.activeLeave?.outDate || undefined}
                        value={leaveIn.inDate}
                        onChange={(e) => setLeaveIn({ ...leaveIn, inDate: e.target.value })}
                        required
                      />
                    </div>
                    <div>
                      <label className="field-label">Actual Return Time *</label>
                      <input
                        className="input"
                        type="time"
                        value={leaveIn.inTime}
                        onChange={(e) => setLeaveIn({ ...leaveIn, inTime: e.target.value })}
                        required
                      />
                    </div>
                  </div>
                  <label className="field-label" style={{ marginTop: 12 }}>Remarks (Optional)</label>
                  <input
                    className="input"
                    value={leaveIn.remarks}
                    onChange={(e) => setLeaveIn({ ...leaveIn, remarks: e.target.value })}
                  />
                </>
              )}

              <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
                <button type="button" className="btn btn-ghost" onClick={resetToLookup} disabled={submitting}>
                  Change ID
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ flex: 1, justifyContent: 'center' }}
                  disabled={submitting || (action === 'OUT' && Boolean(confirmed.activeLeave)) || (action === 'IN' && !confirmed.activeLeave)}
                >
                  {submitting ? 'Submitting…' : action === 'OUT' ? 'Submit Leave Out' : 'Submit Leave In'}
                </button>
              </div>
            </form>
          )}

          {/* STEP 3B: Outing IN / OUT Form */}
          {step === 'form' && mode === 'outing' && t && (
            <form onSubmit={handleOutingSubmit}>
              <div className="tabbar" style={{ marginBottom: 14 }}>
                <button
                  type="button"
                  className={`tab ${action === 'OUT' ? 'active' : ''}`}
                  onClick={() => { setAction('OUT'); setErrorMsg(''); }}
                >
                  Outing Out
                </button>
                <button
                  type="button"
                  className={`tab ${action === 'IN' ? 'active' : ''}`}
                  onClick={() => { setAction('IN'); setErrorMsg(''); }}
                >
                  Outing In
                </button>
              </div>

              <div className="two-col" style={{ marginBottom: 12 }}>
                <div>
                  <label className="field-label">Trainee ID</label>
                  <input className="input" value={t.traineeId} readOnly disabled />
                </div>
                <div>
                  <label className="field-label">Trainee Name</label>
                  <input className="input" value={t.traineeName} readOnly disabled />
                </div>
              </div>

              {action === 'OUT' ? (
                <>
                  {confirmed.activeOuting && (
                    <div className="notice" style={{ marginBottom: 12, background: '#fffbeb', borderColor: '#fde68a', color: '#92400e' }}>
                      You already have an active Outing Out ({confirmed.activeOuting.id} on {fmtDate(confirmed.activeOuting.outDate)} {confirmed.activeOuting.outTime}). Please switch to <strong>Outing In</strong> to record your return.
                    </div>
                  )}
                  <div className="two-col">
                    <div>
                      <label className="field-label">Room Number</label>
                      <input
                        className="input"
                        value={outingOut.roomNo}
                        readOnly={Boolean(t.roomNo)}
                        disabled={Boolean(t.roomNo)}
                        onChange={(e) => setOutingOut({ ...outingOut, roomNo: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className="field-label">Outing Date *</label>
                      <input
                        className="input"
                        type="date"
                        value={outingOut.outDate}
                        onChange={(e) => setOutingOut({ ...outingOut, outDate: e.target.value })}
                        required
                      />
                    </div>
                  </div>
                  <div className="two-col" style={{ marginTop: 12 }}>
                    <div>
                      <label className="field-label">Outing Time *</label>
                      <input
                        className="input"
                        type="time"
                        value={outingOut.outTime}
                        onChange={(e) => setOutingOut({ ...outingOut, outTime: e.target.value })}
                        required
                      />
                    </div>
                    <div>
                      <label className="field-label">Expected Return Time *</label>
                      <input
                        className="input"
                        type="time"
                        value={outingOut.expectedReturnTime}
                        onChange={(e) => setOutingOut({ ...outingOut, expectedReturnTime: e.target.value })}
                        required
                      />
                    </div>
                  </div>
                  <label className="field-label" style={{ marginTop: 12 }}>Reason *</label>
                  <input
                    className="input"
                    value={outingOut.reason}
                    onChange={(e) => setOutingOut({ ...outingOut, reason: e.target.value })}
                    required
                  />
                  <label className="field-label" style={{ marginTop: 12 }}>Remarks (Optional)</label>
                  <input
                    className="input"
                    value={outingOut.remarks}
                    onChange={(e) => setOutingOut({ ...outingOut, remarks: e.target.value })}
                  />
                </>
              ) : (
                <>
                  {confirmed.activeOuting ? (
                    <div style={{ background: '#f5f3ff', border: '1px solid #ddd6fe', borderRadius: 8, padding: '10px 12px', fontSize: 13, marginBottom: 12 }}>
                      <div><strong>Active Outing:</strong> {confirmed.activeOuting.id}</div>
                      <div><strong>Departed:</strong> {fmtDate(confirmed.activeOuting.outDate)} at {confirmed.activeOuting.outTime}</div>
                      <div><strong>Reason:</strong> {confirmed.activeOuting.reason || '—'}</div>
                    </div>
                  ) : (
                    <div className="notice" style={{ marginBottom: 12, background: '#fef2f2', borderColor: '#fecaca', color: '#991b1b' }}>
                      No active Outing Out record found. You must submit Outing Out before submitting Outing In.
                    </div>
                  )}
                  <div className="two-col">
                    <div>
                      <label className="field-label">Actual Return Date *</label>
                      <input
                        className="input"
                        type="date"
                        min={confirmed.activeOuting?.outDate || undefined}
                        value={outingIn.inDate}
                        onChange={(e) => setOutingIn({ ...outingIn, inDate: e.target.value })}
                        required
                      />
                    </div>
                    <div>
                      <label className="field-label">Actual Return Time *</label>
                      <input
                        className="input"
                        type="time"
                        value={outingIn.inTime}
                        onChange={(e) => setOutingIn({ ...outingIn, inTime: e.target.value })}
                        required
                      />
                    </div>
                  </div>
                  <label className="field-label" style={{ marginTop: 12 }}>Remarks (Optional)</label>
                  <input
                    className="input"
                    value={outingIn.remarks}
                    onChange={(e) => setOutingIn({ ...outingIn, remarks: e.target.value })}
                  />
                </>
              )}

              <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
                <button type="button" className="btn btn-ghost" onClick={resetToLookup} disabled={submitting}>
                  Change ID
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ flex: 1, justifyContent: 'center' }}
                  disabled={submitting || (action === 'OUT' && Boolean(confirmed.activeOuting)) || (action === 'IN' && !confirmed.activeOuting)}
                >
                  {submitting ? 'Submitting…' : action === 'OUT' ? 'Submit Outing Out' : 'Submit Outing In'}
                </button>
              </div>
            </form>
          )}

          {/* STEP 3C: Complaint Form */}
          {step === 'form' && mode === 'complaint' && t && (
            <form onSubmit={handleComplaintSubmit}>
              <div className="two-col" style={{ marginBottom: 12 }}>
                <div>
                  <label className="field-label">Trainee ID</label>
                  <input className="input" value={t.traineeId} readOnly disabled />
                </div>
                <div>
                  <label className="field-label">Trainee Name</label>
                  <input className="input" value={t.traineeName} readOnly disabled />
                </div>
              </div>
              <div className="two-col">
                <div>
                  <label className="field-label">Complaint Category *</label>
                  <select
                    className="input"
                    value={complaint.category}
                    onChange={(e) => setComplaint({ ...complaint, category: e.target.value })}
                    required
                  >
                    {COMPLAINT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="field-label">Complaint Date *</label>
                  <input
                    className="input"
                    type="date"
                    value={complaint.date}
                    onChange={(e) => setComplaint({ ...complaint, date: e.target.value })}
                    required
                  />
                </div>
              </div>
              <label className="field-label" style={{ marginTop: 12 }}>Complaint Description *</label>
              <textarea
                className="input"
                rows={4}
                value={complaint.description}
                onChange={(e) => setComplaint({ ...complaint, description: e.target.value })}
                minLength={5}
                required
              />
              <label className="field-label" style={{ marginTop: 12 }}>Optional Attachment (Image / PDF)</label>
              <input
                className="input"
                type="file"
                accept="image/*,.pdf"
                onChange={handleAttachmentChange}
              />
              {complaint.attachmentName && (
                <div className="muted" style={{ fontSize: 12, marginTop: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Attached: {complaint.attachmentName}</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => setComplaint({ ...complaint, attachment: '', attachmentName: '' })}
                  >
                    Remove
                  </button>
                </div>
              )}

              <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
                <button type="button" className="btn btn-ghost" onClick={resetToLookup} disabled={submitting}>
                  Change ID
                </button>
                <button type="submit" className="btn btn-primary" style={{ flex: 1, justifyContent: 'center' }} disabled={submitting}>
                  {submitting ? 'Submitting Complaint…' : 'Submit Complaint'}
                </button>
              </div>
            </form>
          )}

          {/* STEP 3D: Daily Attendance Form (No shift pre-selected) */}
          {step === 'form' && mode === 'attendance' && t && (
            <form onSubmit={handleAttendanceSubmit}>
              <div className="two-col" style={{ marginBottom: 12 }}>
                <div>
                  <label className="field-label">Trainee ID Number</label>
                  <input className="input" value={t.traineeId || '—'} readOnly disabled />
                </div>
                <div>
                  <label className="field-label">Trainee Name</label>
                  <input className="input" value={t.traineeName || '—'} readOnly disabled />
                </div>
              </div>

              <div className="two-col" style={{ marginBottom: 12 }}>
                <div>
                  <label className="field-label">Hostel Name</label>
                  <input className="input" value={t.hostel || 'Not Allocated'} readOnly disabled />
                </div>
                <div>
                  <label className="field-label">Room Number</label>
                  <input className="input" value={t.roomNo || '—'} readOnly disabled />
                </div>
              </div>

              <div className="two-col" style={{ marginBottom: 14 }}>
                <div>
                  <label className="field-label">Attendance Date (System)</label>
                  <input
                    className="input"
                    value={fmtDate(confirmed?.serverDate || todayStr())}
                    readOnly
                    disabled
                  />
                </div>
                <div>
                  <label className="field-label">Recording Time (Server)</label>
                  <input
                    className="input"
                    value={
                      confirmed?.serverTimestamp
                        ? new Date(confirmed.serverTimestamp).toLocaleTimeString('en-IN', {
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: true,
                          })
                        : currentTimeStr()
                    }
                    readOnly
                    disabled
                  />
                </div>
              </div>

              {confirmed?.todayAttendance && (
                <div
                  className="notice"
                  style={{
                    marginBottom: 14,
                    background: '#fffbeb',
                    borderColor: '#fde68a',
                    color: '#92400e',
                  }}
                >
                  Attendance already recorded for today ({fmtDate(confirmed.todayAttendance.date)} ·{' '}
                  <strong>
                    {ATTENDANCE_SHIFTS.find((s) => s.value === confirmed.todayAttendance.shift)?.label ||
                      confirmed.todayAttendance.shift}
                  </strong>
                  ). Duplicate submission for the same date/shift is blocked.
                </div>
              )}

              <div style={{ marginBottom: 14 }}>
                <label className="field-label">Select Your Shift *</label>
                <div
                  role="radiogroup"
                  aria-label="Select Your Shift"
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))',
                    gap: 8,
                    marginTop: 6,
                  }}
                >
                  {ATTENDANCE_SHIFTS.map((opt) => {
                    const selected = attendanceShift === opt.value;
                    return (
                      <label
                        key={opt.value}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          padding: '10px 12px',
                          borderRadius: 10,
                          border: `1.5px solid ${selected ? 'var(--purple-600, #7c3aed)' : 'var(--gray-300, #cbd5e1)'}`,
                          background: selected ? 'var(--purple-50, #f5f3ff)' : '#ffffff',
                          color: selected ? 'var(--purple-900, #2e1065)' : 'var(--gray-800, #1e293b)',
                          fontWeight: selected ? 700 : 600,
                          fontSize: 13.5,
                          cursor: 'pointer',
                        }}
                      >
                        <input
                          type="radio"
                          name="attendanceShift"
                          value={opt.value}
                          checked={selected}
                          onChange={() => {
                            setAttendanceShift(opt.value);
                            if (errorMsg) setErrorMsg('');
                          }}
                          style={{ accentColor: 'var(--purple-600, #7c3aed)' }}
                        />
                        <span>{opt.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
                <button type="button" className="btn btn-ghost" onClick={resetToLookup} disabled={submitting}>
                  Change ID
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ flex: 1, justifyContent: 'center' }}
                  disabled={submitting || !attendanceShift}
                >
                  {submitting ? 'Submitting Attendance…' : 'Submit Attendance'}
                </button>
              </div>
            </form>
          )}

          {/* STEP 4: Success Confirmation */}
          {step === 'done' && submitResult && (
            <div style={{ textAlign: 'center', padding: '12px 0' }}>
              <div className="kpi-icon" style={{ width: 52, height: 52, borderRadius: 16, margin: '0 auto' }}>
                <Icon name="check" size={26} />
              </div>
              <h3 style={{ marginTop: 14, marginBottom: 6 }}>Submitted Successfully</h3>
              <p className="muted" style={{ margin: '0 0 12px', fontSize: 14 }}>
                {submitResult.message}
              </p>
              {mode === 'attendance' && submitResult.record && (
                <div
                  style={{
                    textAlign: 'left',
                    background: '#f8fafc',
                    border: '1px solid var(--border, #e2e8f0)',
                    borderRadius: 10,
                    padding: '12px 14px',
                    marginBottom: 16,
                    fontSize: 13,
                    display: 'grid',
                    gap: 6,
                  }}
                >
                  <div><strong>Trainee:</strong> {submitResult.record.traineeName} ({submitResult.record.traineeId})</div>
                  <div><strong>Hostel / Room:</strong> {submitResult.record.hostel || 'Not Allocated'}{submitResult.record.roomNo ? ` · Room ${submitResult.record.roomNo}` : ''}</div>
                  <div><strong>Shift &amp; Status:</strong> {submitResult.record.shiftLabel} ({submitResult.record.attendanceStatus})</div>
                  <div>
                    <strong>Recorded At:</strong> {fmtDate(submitResult.record.date)}{' '}
                    {submitResult.record.scannedAt
                      ? `· ${new Date(submitResult.record.scannedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })}`
                      : ''}
                  </div>
                </div>
              )}
              {(submitResult.complaintId || submitResult.record?.id) && (
                <div style={{ display: 'inline-block', background: '#f5f3ff', border: '1px solid #ddd6fe', padding: '8px 14px', borderRadius: 8, fontFamily: 'monospace', fontWeight: 700, color: '#4c1d95', marginBottom: 16 }}>
                  Reference ID: {submitResult.complaintId || submitResult.record.id}
                </div>
              )}
              <div>
                <button type="button" className="btn btn-primary" onClick={resetToLookup}>
                  Done / Submit Another
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
