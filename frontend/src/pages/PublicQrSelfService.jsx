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

const LEAVE_TYPES = [
  'Casual Leave',
  'Sick Leave',
  'Home / Personal Leave',
  'Emergency Leave',
  'Official / Training Leave',
  'Other',
];

const MODE_META = {
  leave: {
    title: 'Leave OUT / IN Self-Service',
    subtitle: 'Scan this QR to mark Leave OUT when departing, or mark Leave IN when returning.',
    icon: 'calendarX',
  },
  outing: {
    title: 'Outing OUT / IN Self-Service',
    subtitle: 'Scan this QR to mark Outing OUT when departing, or mark Outing IN when returning.',
    icon: 'arrowBox',
  },
  'permanent-vacate': {
    title: 'Permanent Vacate Application Form',
    subtitle: 'Submit your Permanent Vacate application using your Trainee ID.',
    icon: 'doorExit',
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

function TraineeDetailsBox({ t }) {
  return (
    <div
      style={{
        background: '#f8fafc',
        border: '1px solid var(--border, #e2e8f0)',
        borderRadius: 10,
        padding: '12px 14px',
        marginBottom: 14,
      }}
    >
      <div
        className="muted"
        style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 8 }}
      >
        Verified Trainee Details
      </div>
      <div className="info-grid" style={{ gap: '8px 14px' }}>
        <div className="info-item">
          <div className="info-k">Trainee ID</div>
          <div className="info-v">{t.traineeId || '—'}</div>
        </div>
        <div className="info-item">
          <div className="info-k">Trainee Name</div>
          <div className="info-v">{t.traineeName || '—'}</div>
        </div>
        <div className="info-item">
          <div className="info-k">Mobile Number</div>
          <div className="info-v">{t.mobile || '—'}</div>
        </div>
        <div className="info-item">
          <div className="info-k">Room Number</div>
          <div className="info-v">{t.roomNo ? (t.hostel ? `${t.hostel} · ${t.roomNo}` : t.roomNo) : 'Not Allocated'}</div>
        </div>
        <div className="info-item" style={{ gridColumn: '1 / -1' }}>
          <div className="info-k">Department</div>
          <div className="info-v">{t.department || '—'}</div>
        </div>
      </div>
    </div>
  );
}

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
  const [confirmed, setConfirmed] = useState(null); // { confirmToken, trainee, activeLeave, activeOuting, activePermanentVacate }

  // Form states for Outing, Leave, Permanent Vacate, Complaint, Attendance
  const [outingForm, setOutingForm] = useState({
    outDate: todayStr(),
    outTime: currentTimeStr(),
    expectedReturnDate: todayStr(),
    expectedReturnTime: '',
    destination: '',
    purpose: '',
    contactNumber: '',
    remarks: '',
  });

  const [leaveForm, setLeaveForm] = useState({
    leaveType: LEAVE_TYPES[0],
    outDate: todayStr(),
    expectedReturnDate: todayStr(),
    outTime: currentTimeStr(),
    reason: '',
    destination: '',
    contactNumber: '',
    remarks: '',
  });

  const [returnRemarks, setReturnRemarks] = useState('');

  const [permVacateForm, setPermVacateForm] = useState({
    requestedVacateDate: todayStr(),
    reason: '',
    forwardingAddress: '',
    contactNumber: '',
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
    setReturnRemarks('');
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
      const srvDate = res.serverDate || todayStr();
      const srvTime = res.serverTime || currentTimeStr();
      setOutingForm({
        outDate: srvDate,
        outTime: srvTime,
        expectedReturnDate: srvDate,
        expectedReturnTime: '',
        destination: '',
        purpose: '',
        contactNumber: res.trainee?.mobile || '',
        remarks: '',
      });
      setLeaveForm({
        leaveType: LEAVE_TYPES[0],
        outDate: srvDate,
        expectedReturnDate: srvDate,
        outTime: srvTime,
        reason: '',
        destination: '',
        contactNumber: res.trainee?.mobile || '',
        remarks: '',
      });
      setReturnRemarks('');
      setPermVacateForm((p) => ({
        ...p,
        requestedVacateDate: srvDate,
      }));
      setComplaint((p) => ({ ...p, date: srvDate }));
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
    if (confirmed.activeLeave) {
      setSubmitting(true);
      setErrorMsg('');
      try {
        const res = await api('/api/public/qr/leave/in', {
          method: 'POST',
          body: { confirmToken: confirmed.confirmToken, remarks: returnRemarks },
          auth: false,
        });
        setSubmitResult(res);
        setStep('done');
      } catch (err) {
        setErrorMsg(err.message || 'Failed to confirm Leave IN.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (leaveForm.expectedReturnDate < leaveForm.outDate) {
      setErrorMsg('Expected Return Date cannot be before Leave Start Date.');
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await api('/api/public/qr/leave', {
        method: 'POST',
        body: { confirmToken: confirmed.confirmToken, ...leaveForm },
        auth: false,
      });
      setSubmitResult(res);
      setStep('done');
    } catch (err) {
      setErrorMsg(err.message || 'Failed to submit Leave OUT.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOutingSubmit = async (e) => {
    e.preventDefault();
    if (submitting || !confirmed?.confirmToken) return;
    if (confirmed.activeOuting) {
      setSubmitting(true);
      setErrorMsg('');
      try {
        const res = await api('/api/public/qr/outing/in', {
          method: 'POST',
          body: { confirmToken: confirmed.confirmToken, remarks: returnRemarks },
          auth: false,
        });
        setSubmitResult(res);
        setStep('done');
      } catch (err) {
        setErrorMsg(err.message || 'Failed to confirm Outing IN.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (outingForm.expectedReturnDate < outingForm.outDate) {
      setErrorMsg('Expected Return Date cannot be before Out Date.');
      return;
    }
    if (
      outingForm.expectedReturnDate === outingForm.outDate &&
      outingForm.expectedReturnTime &&
      outingForm.expectedReturnTime < outingForm.outTime
    ) {
      setErrorMsg('Expected Return Time cannot be before Out Time.');
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await api('/api/public/qr/outing', {
        method: 'POST',
        body: { confirmToken: confirmed.confirmToken, ...outingForm },
        auth: false,
      });
      setSubmitResult(res);
      setStep('done');
    } catch (err) {
      setErrorMsg(err.message || 'Failed to submit Outing OUT.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePermanentVacateSubmit = async (e) => {
    e.preventDefault();
    if (submitting || !confirmed?.confirmToken) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await api('/api/public/qr/permanent-vacate', {
        method: 'POST',
        body: { confirmToken: confirmed.confirmToken, ...permVacateForm },
        auth: false,
      });
      setSubmitResult(res);
      setStep('done');
    } catch (err) {
      setErrorMsg(err.message || 'Failed to submit Permanent Vacate application.');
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

          {/* STEP 3A: Leave OUT / IN Form */}
          {step === 'form' && mode === 'leave' && t && (
            <form onSubmit={handleLeaveSubmit}>
              <TraineeDetailsBox t={t} />

              {confirmed.activeLeave ? (
                <>
                  <div
                    className="notice"
                    style={{
                      marginBottom: 14,
                      background: '#fffbeb',
                      borderColor: '#fde68a',
                      color: '#92400e',
                    }}
                  >
                    <strong>Status: Currently OUT on Leave ({confirmed.activeLeave.id})</strong>
                    <div style={{ fontSize: 12.5, marginTop: 3 }}>
                      Review your OUT details below and confirm your return (IN) to the hostel.
                    </div>
                  </div>

                  <div
                    style={{
                      background: '#f5f3ff',
                      border: '1px solid #ddd6fe',
                      borderRadius: 10,
                      padding: '12px 14px',
                      marginBottom: 14,
                    }}
                  >
                    <div className="info-grid" style={{ gap: '8px 14px' }}>
                      <div className="info-item">
                        <div className="info-k">Trainee ID</div>
                        <div className="info-v">{t.traineeId}</div>
                      </div>
                      <div className="info-item">
                        <div className="info-k">Trainee Name</div>
                        <div className="info-v">{t.traineeName}</div>
                      </div>
                      <div className="info-item">
                        <div className="info-k">OUT Date</div>
                        <div className="info-v">{fmtDate(confirmed.activeLeave.outDate)}</div>
                      </div>
                      <div className="info-item">
                        <div className="info-k">OUT Time</div>
                        <div className="info-v">{confirmed.activeLeave.outTime || '—'}</div>
                      </div>
                      <div className="info-item">
                        <div className="info-k">Leave Type</div>
                        <div className="info-v">{confirmed.activeLeave.leaveType || 'Casual Leave'}</div>
                      </div>
                      <div className="info-item">
                        <div className="info-k">Expected Return</div>
                        <div className="info-v">{fmtDate(confirmed.activeLeave.expectedReturnDate)}</div>
                      </div>
                      <div className="info-item" style={{ gridColumn: '1 / -1' }}>
                        <div className="info-k">Destination</div>
                        <div className="info-v">{confirmed.activeLeave.destination || '—'}</div>
                      </div>
                      <div className="info-item" style={{ gridColumn: '1 / -1' }}>
                        <div className="info-k">Reason</div>
                        <div className="info-v">{confirmed.activeLeave.reason || '—'}</div>
                      </div>
                    </div>
                  </div>

                  <label className="field-label">Return Remarks (Optional)</label>
                  <input
                    className="input"
                    placeholder="Optional note on return…"
                    value={returnRemarks}
                    onChange={(e) => setReturnRemarks(e.target.value)}
                  />
                </>
              ) : (
                <>
                  <div
                    className="notice"
                    style={{
                      marginBottom: 14,
                      background: '#f5f3ff',
                      borderColor: '#ddd6fe',
                      color: '#4c1d95',
                    }}
                  >
                    <strong>Leave OUT Form</strong> — Fill in your leave details to mark yourself as OUT.
                  </div>

                  <label className="field-label">Leave Type *</label>
                  <select
                    className="input"
                    value={leaveForm.leaveType}
                    onChange={(e) => setLeaveForm({ ...leaveForm, leaveType: e.target.value })}
                    required
                  >
                    {LEAVE_TYPES.map((lt) => (
                      <option key={lt} value={lt}>{lt}</option>
                    ))}
                  </select>

                  <label className="field-label" style={{ marginTop: 12 }}>Reason for Leave *</label>
                  <input
                    className="input"
                    placeholder="Enter reason for leave…"
                    value={leaveForm.reason}
                    onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })}
                    required
                  />

                  <label className="field-label" style={{ marginTop: 12 }}>Going To / Address *</label>
                  <input
                    className="input"
                    placeholder="Destination city or address…"
                    value={leaveForm.destination}
                    onChange={(e) => setLeaveForm({ ...leaveForm, destination: e.target.value })}
                    required
                  />

                  <div className="two-col" style={{ marginTop: 12 }}>
                    <div>
                      <label className="field-label">Leave Start Date *</label>
                      <input
                        className="input"
                        type="date"
                        value={leaveForm.outDate}
                        onChange={(e) => setLeaveForm({ ...leaveForm, outDate: e.target.value })}
                        required
                      />
                    </div>
                    <div>
                      <label className="field-label">Expected Return Date *</label>
                      <input
                        className="input"
                        type="date"
                        min={leaveForm.outDate}
                        value={leaveForm.expectedReturnDate}
                        onChange={(e) => setLeaveForm({ ...leaveForm, expectedReturnDate: e.target.value })}
                        required
                      />
                    </div>
                  </div>

                  <div className="two-col" style={{ marginTop: 12 }}>
                    <div>
                      <label className="field-label">Out Time *</label>
                      <input
                        className="input"
                        type="time"
                        value={leaveForm.outTime}
                        onChange={(e) => setLeaveForm({ ...leaveForm, outTime: e.target.value })}
                        required
                      />
                    </div>
                    <div>
                      <label className="field-label">Additional Remarks (Optional)</label>
                      <input
                        className="input"
                        value={leaveForm.remarks}
                        onChange={(e) => setLeaveForm({ ...leaveForm, remarks: e.target.value })}
                      />
                    </div>
                  </div>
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
                  disabled={submitting}
                >
                  {submitting
                    ? confirmed.activeLeave
                      ? 'Confirming Return (IN)…'
                      : 'Recording Leave OUT…'
                    : confirmed.activeLeave
                    ? 'Confirm Leave Return (Mark IN)'
                    : 'Submit Leave OUT'}
                </button>
              </div>
            </form>
          )}

          {/* STEP 3B: Outing OUT / IN Form */}
          {step === 'form' && mode === 'outing' && t && (
            <form onSubmit={handleOutingSubmit}>
              <TraineeDetailsBox t={t} />

              {confirmed.activeOuting ? (
                <>
                  <div
                    className="notice"
                    style={{
                      marginBottom: 14,
                      background: '#fffbeb',
                      borderColor: '#fde68a',
                      color: '#92400e',
                    }}
                  >
                    <strong>Status: Currently OUT on Outing ({confirmed.activeOuting.id})</strong>
                    <div style={{ fontSize: 12.5, marginTop: 3 }}>
                      Review your OUT details below and confirm your return (IN) to the hostel.
                    </div>
                  </div>

                  <div
                    style={{
                      background: '#f5f3ff',
                      border: '1px solid #ddd6fe',
                      borderRadius: 10,
                      padding: '12px 14px',
                      marginBottom: 14,
                    }}
                  >
                    <div className="info-grid" style={{ gap: '8px 14px' }}>
                      <div className="info-item">
                        <div className="info-k">Trainee ID</div>
                        <div className="info-v">{t.traineeId}</div>
                      </div>
                      <div className="info-item">
                        <div className="info-k">Trainee Name</div>
                        <div className="info-v">{t.traineeName}</div>
                      </div>
                      <div className="info-item">
                        <div className="info-k">OUT Date</div>
                        <div className="info-v">{fmtDate(confirmed.activeOuting.outDate)}</div>
                      </div>
                      <div className="info-item">
                        <div className="info-k">OUT Time</div>
                        <div className="info-v">{confirmed.activeOuting.outTime || '—'}</div>
                      </div>
                      <div className="info-item" style={{ gridColumn: '1 / -1' }}>
                        <div className="info-k">Destination</div>
                        <div className="info-v">{confirmed.activeOuting.destination || '—'}</div>
                      </div>
                      <div className="info-item" style={{ gridColumn: '1 / -1' }}>
                        <div className="info-k">Reason</div>
                        <div className="info-v">{confirmed.activeOuting.reason || confirmed.activeOuting.purpose || '—'}</div>
                      </div>
                    </div>
                  </div>

                  <label className="field-label">Return Remarks (Optional)</label>
                  <input
                    className="input"
                    placeholder="Optional note on return…"
                    value={returnRemarks}
                    onChange={(e) => setReturnRemarks(e.target.value)}
                  />
                </>
              ) : (
                <>
                  <div
                    className="notice"
                    style={{
                      marginBottom: 14,
                      background: '#f5f3ff',
                      borderColor: '#ddd6fe',
                      color: '#4c1d95',
                    }}
                  >
                    <strong>Outing OUT Form</strong> — Fill in your outing details to mark yourself as OUT.
                  </div>

                  <label className="field-label">Destination / Going To *</label>
                  <input
                    className="input"
                    placeholder="Where are you going?"
                    value={outingForm.destination}
                    onChange={(e) => setOutingForm({ ...outingForm, destination: e.target.value })}
                    required
                  />

                  <label className="field-label" style={{ marginTop: 12 }}>Reason for Outing *</label>
                  <input
                    className="input"
                    placeholder="Purpose / reason for outing…"
                    value={outingForm.purpose}
                    onChange={(e) => setOutingForm({ ...outingForm, purpose: e.target.value })}
                    required
                  />

                  <div className="two-col" style={{ marginTop: 12 }}>
                    <div>
                      <label className="field-label">Out Date *</label>
                      <input
                        className="input"
                        type="date"
                        value={outingForm.outDate}
                        onChange={(e) => setOutingForm({ ...outingForm, outDate: e.target.value })}
                        required
                      />
                    </div>
                    <div>
                      <label className="field-label">Expected Return Date *</label>
                      <input
                        className="input"
                        type="date"
                        min={outingForm.outDate}
                        value={outingForm.expectedReturnDate}
                        onChange={(e) => setOutingForm({ ...outingForm, expectedReturnDate: e.target.value })}
                        required
                      />
                    </div>
                  </div>

                  <div className="two-col" style={{ marginTop: 12 }}>
                    <div>
                      <label className="field-label">Out Time *</label>
                      <input
                        className="input"
                        type="time"
                        value={outingForm.outTime}
                        onChange={(e) => setOutingForm({ ...outingForm, outTime: e.target.value })}
                        required
                      />
                    </div>
                    <div>
                      <label className="field-label">Additional Remarks (Optional)</label>
                      <input
                        className="input"
                        value={outingForm.remarks}
                        onChange={(e) => setOutingForm({ ...outingForm, remarks: e.target.value })}
                      />
                    </div>
                  </div>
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
                  disabled={submitting}
                >
                  {submitting
                    ? confirmed.activeOuting
                      ? 'Confirming Return (IN)…'
                      : 'Recording Outing OUT…'
                    : confirmed.activeOuting
                    ? 'Confirm Outing Return (Mark IN)'
                    : 'Submit Outing OUT'}
                </button>
              </div>
            </form>
          )}

          {/* STEP 3E: Permanent Vacate Application Form */}
          {step === 'form' && mode === 'permanent-vacate' && t && (
            <form onSubmit={handlePermanentVacateSubmit}>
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

              {confirmed.activePermanentVacate ? (
                <div className="notice" style={{ marginBottom: 14, background: '#fffbeb', borderColor: '#fde68a', color: '#92400e' }}>
                  You already have a Permanent Vacate application (<strong>{confirmed.activePermanentVacate.id}</strong> · Status: <strong>{confirmed.activePermanentVacate.status}</strong>).
                </div>
              ) : (
                <>
                  <div className="two-col">
                    <div>
                      <label className="field-label">Requested Permanent Vacate Date *</label>
                      <input
                        className="input"
                        type="date"
                        value={permVacateForm.requestedVacateDate}
                        onChange={(e) => setPermVacateForm({ ...permVacateForm, requestedVacateDate: e.target.value })}
                        required
                      />
                    </div>
                    <div>
                      <label className="field-label">Contact Number *</label>
                      <input
                        className="input"
                        type="tel"
                        inputMode="numeric"
                        value={permVacateForm.contactNumber}
                        onChange={(e) => setPermVacateForm({ ...permVacateForm, contactNumber: e.target.value })}
                        required
                      />
                    </div>
                  </div>
                  <label className="field-label" style={{ marginTop: 12 }}>Reason for Permanent Vacate *</label>
                  <input
                    className="input"
                    value={permVacateForm.reason}
                    onChange={(e) => setPermVacateForm({ ...permVacateForm, reason: e.target.value })}
                    required
                  />
                  <label className="field-label" style={{ marginTop: 12 }}>Forwarding Address *</label>
                  <textarea
                    className="input"
                    rows={3}
                    value={permVacateForm.forwardingAddress}
                    onChange={(e) => setPermVacateForm({ ...permVacateForm, forwardingAddress: e.target.value })}
                    required
                  />
                  <label className="field-label" style={{ marginTop: 12 }}>Additional Remarks (Optional)</label>
                  <input
                    className="input"
                    value={permVacateForm.remarks}
                    onChange={(e) => setPermVacateForm({ ...permVacateForm, remarks: e.target.value })}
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
                  disabled={submitting || Boolean(confirmed.activePermanentVacate)}
                >
                  {submitting ? 'Submitting Application…' : 'Submit Permanent Vacate Application'}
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
              <h3 style={{ marginTop: 14, marginBottom: 6 }}>
                {submitResult.action === 'OUT'
                  ? 'OUT Recorded Successfully'
                  : submitResult.action === 'IN'
                  ? 'Return Confirmed — Marked IN'
                  : 'Submitted Successfully'}
              </h3>
              <p className="muted" style={{ margin: '0 0 12px', fontSize: 14 }}>
                {submitResult.message}
              </p>
              {(mode === 'outing' || mode === 'leave') && submitResult.record && (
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
                  <div><strong>Movement Type:</strong> {submitResult.record.movementType || mode.toUpperCase()}</div>
                  {submitResult.record.leaveType && (
                    <div><strong>Leave Type:</strong> {submitResult.record.leaveType}</div>
                  )}
                  <div>
                    <strong>OUT Date &amp; Time:</strong> {fmtDate(submitResult.record.outDate)}{' '}
                    {submitResult.record.outTime || ''}
                  </div>
                  {submitResult.action === 'OUT' && submitResult.record.expectedReturnDate && (
                    <div><strong>Expected Return:</strong> {fmtDate(submitResult.record.expectedReturnDate)}</div>
                  )}
                  {submitResult.action === 'IN' && (
                    <>
                      <div>
                        <strong>IN Date &amp; Time:</strong> {fmtDate(submitResult.record.inDate)}{' '}
                        {submitResult.record.inTime || ''}
                      </div>
                      <div><strong>Total Duration Outside:</strong> {submitResult.record.duration || '0 mins'}</div>
                    </>
                  )}
                  <div><strong>Destination:</strong> {submitResult.record.destination || '—'}</div>
                  <div><strong>Reason:</strong> {submitResult.record.reason || '—'}</div>
                  <div>
                    <strong>Movement Status:</strong>{' '}
                    <span style={{ fontWeight: 700, color: submitResult.action === 'IN' ? '#15803d' : '#b45309' }}>
                      {submitResult.record.status} ({submitResult.action === 'IN' ? 'Inside Hostel' : 'Currently Outside'})
                    </span>
                  </div>
                </div>
              )}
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
              {(submitResult.applicationId || submitResult.complaintId || submitResult.record?.id) && (
                <div style={{ display: 'inline-block', background: '#f5f3ff', border: '1px solid #ddd6fe', padding: '8px 14px', borderRadius: 8, fontFamily: 'monospace', fontWeight: 700, color: '#4c1d95', marginBottom: 16 }}>
                  Reference ID: {submitResult.applicationId || submitResult.complaintId || submitResult.record.id}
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
