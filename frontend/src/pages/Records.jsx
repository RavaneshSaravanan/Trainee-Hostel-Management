import { useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { useStore } from '../store.jsx';
import { COMPLAINT_STATUSES } from '../data/constants.js';
import { Badge, Card, Icon, Modal, Table, formData } from '../components/ui.jsx';
import { calculateDuration, currentTimeStr, daysDiff, fmtDate, todayStr } from '../utils/dates.js';
import { api } from '../utils/api.js';

function QrSelfServiceCard({ title, description, hashRoute, filename }) {
  const { notify } = useStore();
  const qrBoxRef = useRef(null);
  const modalQrRef = useRef(null);
  const [viewing, setViewing] = useState(false);

  const url = `${window.location.origin}${window.location.pathname}${hashRoute}`;

  const getQrDataUrl = () => {
    const canvas = modalQrRef.current?.querySelector('canvas') || qrBoxRef.current?.querySelector('canvas');
    return canvas ? canvas.toDataURL('image/png') : '';
  };

  const handleDownload = () => {
    const dataUrl = getQrDataUrl();
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    notify('QR Code downloaded.');
  };

  const handlePrint = () => {
    const dataUrl = getQrDataUrl();
    if (!dataUrl) {
      window.print();
      return;
    }
    const win = window.open('', '_blank', 'width=520,height=640');
    if (!win) {
      window.print();
      return;
    }
    win.document.write(`
      <!doctype html>
      <html>
        <head>
          <title>${title}</title>
          <style>
            body { font-family: Arial, sans-serif; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 92vh; margin: 0; color: #1e1b4b; text-align: center; padding: 24px; }
            .poster { border: 2px solid #7c3aed; border-radius: 16px; padding: 28px 32px; max-width: 380px; }
            h2 { margin: 0 0 8px; font-size: 22px; color: #2e1065; }
            p { margin: 0 0 18px; font-size: 13px; color: #475569; line-height: 1.45; }
            img { width: 240px; height: 240px; display: block; margin: 0 auto 14px; }
            .url { font-size: 11px; color: #64748b; word-break: break-all; }
          </style>
        </head>
        <body>
          <div class="poster">
            <h2>${title}</h2>
            <p>${description}</p>
            <img src="${dataUrl}" alt="${title}" />
            <div class="url">${url}</div>
          </div>
          <script>window.onload = () => { window.print(); };</script>
        </body>
      </html>
    `);
    win.document.close();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      notify('QR form link copied.');
    } catch {
      notify(url);
    }
  };

  return (
    <>
      <div className="card reg-qr-card no-print" style={{ marginBottom: 16 }}>
        <div className="reg-qr-inner">
          <div className="qr-canvas" ref={qrBoxRef} style={{ cursor: 'pointer' }} onClick={() => setViewing(true)} title="Click to enlarge QR Code">
            <QRCodeCanvas value={url} size={132} fgColor="#1F2430" bgColor="#ffffff" includeMargin />
          </div>
          <div className="reg-qr-text">
            <div className="card-title">
              <Icon name="qr" size={17} /> {title}
            </div>
            <p className="muted" style={{ margin: '6px 0 8px', fontSize: 13 }}>
              {description}
            </p>
            <div className="qr-link">{url}</div>
            <div className="qr-actions" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setViewing(true)}>
                <Icon name="eye" size={14} /> View QR
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleDownload}>
                <Icon name="download" size={14} /> Download QR
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handlePrint}>
                <Icon name="print" size={14} /> Print QR
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleCopy}>
                <Icon name="copy" size={14} /> Copy Link
              </button>
            </div>
          </div>
        </div>
      </div>

      {viewing && (
        <Modal
          title={title}
          onClose={() => setViewing(false)}
          actions={
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleDownload}>
                <Icon name="download" size={14} /> Download
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={handlePrint}>
                <Icon name="print" size={14} /> Print
              </button>
            </div>
          }
        >
          <div style={{ textAlign: 'center', padding: '8px 0' }} ref={modalQrRef}>
            <QRCodeCanvas value={url} size={240} fgColor="#1F2430" bgColor="#ffffff" includeMargin />
            <p className="muted" style={{ fontSize: 13, margin: '12px 0 6px' }}>{description}</p>
            <div className="qr-link" style={{ fontSize: 12 }}>{url}</div>
          </div>
        </Modal>
      )}
    </>
  );
}

/* Shared page frame: header text + Add button + table, filtered by ?traineeId when opened from a profile. */
function RecordsPage({ subtitle, addLabel, onAdd, headers, rows, filterId, clearView, empty }) {
  const { navigate } = useStore();
  return (
    <>
      <div className="page-head">
        <div className="muted">
          {filterId
            ? <>Filtered to {filterId} — <a className="link" onClick={() => navigate(clearView)}>clear filter</a></>
            : subtitle}
        </div>
        {onAdd && <button className="btn btn-primary" onClick={onAdd}><Icon name="plus" size={16} /> {addLabel}</button>}
      </div>
      <Card noPad><Table headers={headers} rows={rows} empty={empty || 'No records found.'} /></Card>
    </>
  );
}

const useNameOf = () => {
  const { db } = useStore();
  return (id) => {
    if (!id) return '';
    const clean = String(id).trim().toUpperCase();
    const t = db.trainees.find((x) => (x.traineeId && x.traineeId.toUpperCase() === clean) || (x.qrId && x.qrId.toUpperCase() === clean));
    return t ? t.name : id;
  };
};

/** Looks up the trainee by ID or QR; shows name, hostel, room live. */
function TraineeField({ defaultValue, onSelect, required = true }) {
  const { db } = useStore();
  const [val, setVal] = useState(defaultValue || '');
  const clean = String(val).trim().toUpperCase();
  const trainee = db.trainees.find(
    (t) =>
      (t.traineeId && t.traineeId.toUpperCase() === clean) ||
      (t.qrId && t.qrId.toUpperCase() === clean)
  );

  const handleChange = (e) => {
    const v = e.target.value;
    setVal(v);
    const found = db.trainees.find(
      (t) =>
        (t.traineeId && t.traineeId.toUpperCase() === v.trim().toUpperCase()) ||
        (t.qrId && t.qrId.toUpperCase() === v.trim().toUpperCase())
    );
    if (onSelect) onSelect(found || null);
  };

  return (
    <>
      <label className="field-label">Trainee ID or QR ID {required ? '*' : ''}</label>
      <input
        className="input"
        name="traineeId"
        list="trainee-picker-list"
        value={val}
        onChange={handleChange}
        required={required}
      />
      <datalist id="trainee-picker-list">
        {db.trainees.map((t) => (
          <option key={t.qrId || t.traineeId} value={t.traineeId || t.qrId}>
            {t.name} ({t.hostel || 'Unallocated'} {t.roomNo ? `Room ${t.roomNo}` : ''})
          </option>
        ))}
      </datalist>
      <div className="muted" style={{ marginTop: 4, minHeight: 18, fontSize: 13 }}>
        {trainee ? (
          <span style={{ color: 'var(--primary, #7c3aed)', fontWeight: 500 }}>
            ✓ {trainee.name} · {trainee.hostel || 'No Hostel'}{trainee.roomNo ? ` (Room ${trainee.roomNo})` : ''} · Status: {trainee.hostelStatus}
          </span>
        ) : val ? (
          <span style={{ color: 'var(--red, #ef4444)' }}>No matching trainee found</span>
        ) : (
          'Select or enter a trainee'
        )}
      </div>
    </>
  );
}

const normalize = (d) => ({ ...d, traineeId: String(d.traineeId || '').trim().toUpperCase() });

function DeleteRecordConfirmModal({ record, recordType, onClose, onConfirm }) {
  const [busy, setBusy] = useState(false);
  const traineeName = record?.traineeName || record?.name || '';
  const traineeId = record?.traineeId || record?.qrId || '';

  return (
    <Modal
      title={`Delete ${recordType} Record`}
      onClose={onClose}
      submitLabel={busy ? 'Deleting…' : 'Yes, Delete Record'}
      onSubmit={async () => {
        setBusy(true);
        await onConfirm(record.id);
        setBusy(false);
        onClose();
      }}
    >
      <div style={{ padding: '8px 0' }}>
        <p style={{ margin: '0 0 14px 0', fontSize: 14 }}>
          Are you sure you want to permanently delete this <strong>{recordType}</strong> record?
        </p>
        <div style={{ background: '#fef2f2', borderLeft: '4px solid #ef4444', padding: '12px 16px', borderRadius: 6, fontSize: 13, marginBottom: 14 }}>
          <div style={{ marginBottom: 4 }}>• <strong>Record ID:</strong> <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{record.id}</span></div>
          <div style={{ marginBottom: 4 }}>• <strong>Trainee:</strong> {traineeName || '—'} {traineeId ? `(${traineeId})` : ''}</div>
          {record.leaveType && <div style={{ marginBottom: 4 }}>• <strong>Leave Type:</strong> {record.leaveType}</div>}
          {record.type && <div style={{ marginBottom: 4 }}>• <strong>Outing Type:</strong> {record.type}</div>}
          {record.outDate && <div style={{ marginBottom: 4 }}>• <strong>Date:</strong> {fmtDate(record.outDate)} {record.outTime || ''}</div>}
          {record.resignationDate && <div style={{ marginBottom: 4 }}>• <strong>Resignation Date:</strong> {fmtDate(record.resignationDate)}</div>}
          {record.reason && <div>• <strong>Reason:</strong> {record.reason}</div>}
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>
          Note: This action only removes the history record. The trainee's master profile and unrelated attendance records are preserved.
        </p>
      </div>
    </Modal>
  );
}

/* ============ LEAVE (IN/OUT Return Tracking + QR Self-Service) ============ */
export function Leave() {
  const { db, route, navigate, getTrainee, saveLeave, deleteLeaveRecord, refreshState, isSuper, notify } = useStore();
  const nameOf = useNameOf();
  const [tab, setTab] = useState('all'); // 'all' | 'open' | 'history'
  const [q, setQ] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [showDeparture, setShowDeparture] = useState(false);
  const [closingRec, setClosingRec] = useState(null);
  const [deletingRec, setDeletingRec] = useState(null);
  const filterId = route.params.traineeId || '';

  const lc = q.trim().toLowerCase();
  const allLeaves = db.leaves
    .filter((l) => !filterId || l.traineeId === filterId || l.qrId === filterId)
    .filter((l) => {
      const tName = l.traineeName || nameOf(l.traineeId || l.qrId);
      if (lc && ![l.id, l.traineeId, l.qrId, tName].some((v) => String(v || '').toLowerCase().includes(lc))) {
        return false;
      }
      const dStr = String(l.outDate || l.fromDate || l.leaveDate || '').slice(0, 10);
      if (fromDate && (!dStr || dStr < fromDate)) return false;
      if (toDate && (!dStr || dStr > toDate)) return false;
      return true;
    });

  const openLeaves = allLeaves
    .filter((l) => !l.inTime && !l.isCompleted)
    .sort((a, b) => ((a.outDate || a.fromDate) < (b.outDate || b.fromDate) ? 1 : -1));
  const historyLeaves = allLeaves
    .filter((l) => l.inTime || l.isCompleted)
    .sort((a, b) => ((a.outDate || a.fromDate) < (b.outDate || b.fromDate) ? 1 : -1));
  const combinedLeaves = [...openLeaves, ...historyLeaves];

  const renderTraineeIdCell = (l) => {
    const idVal = l.traineeId || l.qrId || '—';
    return idVal !== '—' ? (
      <a className="link" title="View individual trainee leave history" onClick={() => navigate('leave', { traineeId: idVal })}>
        {idVal}
      </a>
    ) : '—';
  };

  const openRows = openLeaves.map((l, idx) => [
    idx + 1,
    <strong>{l.traineeName || nameOf(l.traineeId || l.qrId)}</strong>,
    renderTraineeIdCell(l),
    l.hostel ? `${l.hostel} · Rm ${l.roomNo || '—'}` : (l.roomNo ? `Rm ${l.roomNo}` : '—'),
    <span className="chip">{l.leaveType || 'Casual Leave'}</span>,
    `${fmtDate(l.outDate || l.fromDate)} ${l.outTime || ''}`.trim(),
    l.expectedReturnDate ? `${fmtDate(l.expectedReturnDate)} ${l.expectedReturnTime || ''}`.trim() : '—',
    l.reason || '—',
    <span className="chip chip-amber">ON LEAVE</span>,
    <div style={{ display: 'flex', gap: 6 }}>
      <button
        className="btn btn-primary btn-xs"
        onClick={() => setClosingRec(l)}
        title="Record Return (IN)"
      >
        <Icon name="check" size={13} /> Return (IN)
      </button>
      {isSuper && (
        <button
          className="btn btn-ghost btn-xs"
          style={{ color: '#ef4444' }}
          onClick={() => setDeletingRec(l)}
          title="Delete Leave Record (Super Admin Only)"
        >
          <Icon name="trash" size={13} />
        </button>
      )}
    </div>,
  ]);

  const historyRows = historyLeaves.map((l) => [
    l.id,
    <strong>{l.traineeName || nameOf(l.traineeId || l.qrId)}</strong>,
    renderTraineeIdCell(l),
    l.leaveType || 'Casual Leave',
    `${fmtDate(l.outDate || l.fromDate)}${l.outTime ? ` ${l.outTime}` : ''}`,
    `${fmtDate(l.inDate || l.toDate)}${l.inTime ? ` ${l.inTime}` : ''}`,
    <strong>{l.duration || `${l.days || 1} day(s)`}</strong>,
    l.reason || '—',
    l.remarks || '—',
    <span className="chip chip-green">COMPLETED</span>,
    ...(isSuper
      ? [
          <button
            className="btn btn-ghost btn-xs"
            style={{ color: '#ef4444' }}
            onClick={() => setDeletingRec(l)}
            title="Delete Leave Record (Super Admin Only)"
          >
            <Icon name="trash" size={13} />
          </button>,
        ]
      : []),
  ]);

  const allRows = combinedLeaves.map((l) => {
    const completed = Boolean(l.inTime || l.isCompleted);
    return [
      l.id || '—',
      <strong>{l.traineeName || nameOf(l.traineeId || l.qrId)}</strong>,
      renderTraineeIdCell(l),
      l.roomNo ? `Room ${l.roomNo}` : '—',
      `${fmtDate(l.outDate || l.fromDate)}${l.outTime ? ` ${l.outTime}` : ''}`,
      l.expectedReturnDate ? `${fmtDate(l.expectedReturnDate)}${l.expectedReturnTime ? ` ${l.expectedReturnTime}` : ''}` : '—',
      completed ? `${fmtDate(l.inDate || l.toDate)}${l.inTime ? ` ${l.inTime}` : ''}` : 'Pending Return',
      l.reason || '—',
      <span className={`chip ${completed ? 'chip-green' : 'chip-amber'}`}>{completed ? 'LEAVE IN (COMPLETED)' : 'LEAVE OUT (ACTIVE)'}</span>,
      <div style={{ display: 'flex', gap: 6 }}>
        {!completed && (
          <button className="btn btn-primary btn-xs" onClick={() => setClosingRec(l)}>
            <Icon name="check" size={13} /> Return (IN)
          </button>
        )}
        {isSuper && (
          <button
            className="btn btn-ghost btn-xs"
            style={{ color: '#ef4444' }}
            onClick={() => setDeletingRec(l)}
            title="Delete Leave Record (Super Admin Only)"
          >
            <Icon name="trash" size={13} />
          </button>
        )}
      </div>,
    ];
  });

  return (
    <>
      <div className="page-head" style={{ marginBottom: 16 }}>
        <div>
          <div className="card-title">Leave Management</div>
          <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>
            {filterId ? (
              <>Showing leave history for <strong>{filterId}</strong> — <a className="link" onClick={() => navigate('leave')}>Show all trainees</a></>
            ) : (
              'Complete Leave Out and Leave In tracking with trainee QR self-service.'
            )}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-primary" onClick={() => setShowDeparture(true)}>
            <Icon name="plus" size={16} /> Record Leave Departure (OUT)
          </button>
          {openLeaves.length > 0 && (
            <button className="btn btn-ghost" onClick={() => setClosingRec(openLeaves[0])}>
              <Icon name="check" size={16} /> Record Return (IN)
            </button>
          )}
        </div>
      </div>

      <QrSelfServiceCard
        title="Leave Self-Service QR Code (Leave Out & Leave In)"
        description="Trainees scan this single QR code on their phone, confirm their Trainee ID & Name, and submit Leave Out or Leave In."
        hashRoute="#/qr/leave"
        filename="leave-self-service-qr.png"
      />

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="filter-bar">
          <input
            className="input"
            placeholder="Search by Trainee ID or Trainee Name…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <input className="input" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} title="From date" />
          <input className="input" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} title="To date" />
          {(q || fromDate || toDate || filterId) && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setQ('');
                setFromDate('');
                setToDate('');
                if (filterId) navigate('leave');
              }}
            >
              <Icon name="x" size={14} /> Clear
            </button>
          )}
        </div>
      </div>

      <div className="tabbar" style={{ marginBottom: 16 }}>
        <button className={`tab ${tab === 'all' ? 'active' : ''}`} onClick={() => setTab('all')}>
          All Leave Records ({combinedLeaves.length})
        </button>
        <button className={`tab ${tab === 'open' ? 'active' : ''}`} onClick={() => setTab('open')}>
          Leave Out / Active ({openLeaves.length})
        </button>
        <button className={`tab ${tab === 'history' ? 'active' : ''}`} onClick={() => setTab('history')}>
          Leave In / History ({historyLeaves.length})
        </button>
      </div>

      {tab === 'all' ? (
        <Card noPad>
          <Table
            headers={['Leave ID', 'Trainee Name', 'Trainee ID', 'Room', 'Leave Out', 'Expected Return', 'Actual Return', 'Reason', 'Status', 'Actions']}
            rows={allRows}
            empty="No leave records found matching the filters."
          />
        </Card>
      ) : tab === 'open' ? (
        <Card noPad>
          <Table
            headers={['S.No', 'Trainee Name', 'Trainee ID', 'Hostel & Room', 'Leave Type', 'Leave Out', 'Expected Return', 'Reason', 'Status', 'Actions']}
            rows={openRows}
            empty="No trainees are currently on leave."
          />
        </Card>
      ) : (
        <Card noPad>
          <Table
            headers={[
              'Leave ID', 'Trainee Name', 'Trainee ID', 'Leave Type', 'Leave Out', 'Leave In', 'Duration', 'Reason', 'Remarks', 'Status',
              ...(isSuper ? ['Action'] : []),
            ]}
            rows={historyRows}
            empty="No completed leave history records found."
          />
        </Card>
      )}

      {showDeparture && (
        <LeaveDepartureModal
          onClose={() => setShowDeparture(false)}
          onSave={async (data) => {
            const trainee = getTrainee(data.traineeId);
            if (!trainee) { notify('Unknown Trainee ID.'); return; }
            const hasOpen = db.leaves.some((l) => (!l.inTime && !l.isCompleted) && (l.traineeId === trainee.traineeId || (l.qrId && l.qrId === trainee.qrId)));
            if (hasOpen) { notify(`${trainee.name} is already marked ON LEAVE. Please record return first.`); return; }

            let savedOnBackend = false;
            try {
              const res = await api('/api/records/leave/out', {
                method: 'POST',
                body: {
                  traineeId: trainee.traineeId || trainee.qrId,
                  outDate: data.outDate,
                  outTime: data.outTime,
                  expectedReturnDate: data.expectedReturnDate,
                  expectedReturnTime: data.expectedReturnTime,
                  leaveType: data.leaveType,
                  reason: data.reason,
                  remarks: data.remarks,
                },
              });
              savedOnBackend = Boolean(res?.ok);
            } catch (e) {
              if (e.status && e.status < 500) {
                notify(e.message || 'Could not record leave departure.');
                return;
              }
            }

            if (savedOnBackend) {
              await refreshState();
            } else {
              saveLeave({
                traineeId: trainee.traineeId || '',
                qrId: trainee.qrId || '',
                traineeName: trainee.name,
                hostel: trainee.hostel || '',
                roomNo: trainee.roomNo || '',
                leaveType: data.leaveType,
                reason: data.reason,
                outDate: data.outDate,
                outTime: data.outTime,
                expectedReturnDate: data.expectedReturnDate || '',
                expectedReturnTime: data.expectedReturnTime || '',
                fromDate: data.outDate,
                status: 'APPROVED',
                isCompleted: false,
                remarks: data.remarks,
              });
            }
            notify(`Departure recorded: ${trainee.name} is now marked ON LEAVE.`);
            setShowDeparture(false);
          }}
        />
      )}

      {closingRec && (
        <LeaveReturnModal
          rec={closingRec}
          onClose={() => setClosingRec(null)}
          onSave={async ({ inDate, inTime, remarks }) => {
            const outDate = closingRec.outDate || closingRec.fromDate || todayStr();
            const outTime = closingRec.outTime || '00:00';
            const duration = calculateDuration(outDate, outTime, inDate, inTime);
            const days = Math.max(1, daysDiff(outDate, inDate) + 1);

            let savedOnBackend = false;
            try {
              const res = await api('/api/records/leave/in', {
                method: 'POST',
                body: {
                  id: closingRec.id,
                  traineeId: closingRec.traineeId || closingRec.qrId,
                  inDate,
                  inTime,
                  remarks,
                },
              });
              savedOnBackend = Boolean(res?.ok);
            } catch (e) {
              if (e.status && e.status < 500) {
                notify(e.message || 'Could not record leave return.');
                return;
              }
            }

            if (savedOnBackend) {
              await refreshState();
            } else {
              saveLeave(
                {
                  ...closingRec,
                  inDate,
                  inTime,
                  duration,
                  days,
                  toDate: inDate,
                  isCompleted: true,
                  remarks: remarks ? (closingRec.remarks ? `${closingRec.remarks}; ${remarks}` : remarks) : closingRec.remarks,
                },
                closingRec.id
              );
            }

            notify(`Return recorded for ${closingRec.traineeName || 'Trainee'}. Duration: ${duration}. Status restored to ACTIVE.`);
            setClosingRec(null);
          }}
        />
      )}

      {deletingRec && (
        <DeleteRecordConfirmModal
          record={deletingRec}
          recordType="Leave"
          onClose={() => setDeletingRec(null)}
          onConfirm={deleteLeaveRecord}
        />
      )}
    </>
  );
}

function LeaveDepartureModal({ onClose, onSave }) {
  const [selectedTrainee, setSelectedTrainee] = useState(null);
  const [outDate, setOutDate] = useState(todayStr());
  const [outTime, setOutTime] = useState(currentTimeStr());
  const [expectedReturnDate, setExpectedReturnDate] = useState('');
  const [expectedReturnTime, setExpectedReturnTime] = useState('');

  return (
    <Modal
      title="Record Leave Departure (OUT)"
      onClose={onClose}
      onSubmit={(e) => {
        const d = formData(e);
        onSave({ ...d, outDate, outTime, expectedReturnDate, expectedReturnTime });
      }}
      submitLabel="Confirm Departure (OUT)"
    >
      <TraineeField onSelect={setSelectedTrainee} />
      <div className="two-col" style={{ marginTop: 12 }}>
        <div>
          <label className="field-label">Departure Date *</label>
          <input className="input" type="date" name="outDate" value={outDate} onChange={(e) => setOutDate(e.target.value)} required />
        </div>
        <div>
          <label className="field-label">Departure Time *</label>
          <input className="input" type="time" name="outTime" value={outTime} onChange={(e) => setOutTime(e.target.value)} required />
        </div>
      </div>
      <div className="two-col" style={{ marginTop: 12 }}>
        <div>
          <label className="field-label">Expected Return Date</label>
          <input className="input" type="date" name="expectedReturnDate" value={expectedReturnDate} min={outDate} onChange={(e) => setExpectedReturnDate(e.target.value)} />
        </div>
        <div>
          <label className="field-label">Expected Return Time</label>
          <input className="input" type="time" name="expectedReturnTime" value={expectedReturnTime} onChange={(e) => setExpectedReturnTime(e.target.value)} />
        </div>
      </div>
      <div className="two-col" style={{ marginTop: 12 }}>
        <div>
          <label className="field-label">Leave Type *</label>
          <select className="input" name="leaveType" defaultValue="Casual Leave">
            <option>Casual Leave</option><option>Sick Leave</option><option>Emergency Leave</option>
          </select>
        </div>
        <div>
          <label className="field-label">Reason / Destination</label>
          <input className="input" name="reason" placeholder="e.g. Going to hometown" required />
        </div>
      </div>
      <label className="field-label" style={{ marginTop: 12 }}>Remarks (Optional)</label>
      <input className="input" name="remarks" placeholder="Any additional notes..." />
    </Modal>
  );
}

function LeaveReturnModal({ rec, onClose, onSave }) {
  const [inDate, setInDate] = useState(todayStr());
  const [inTime, setInTime] = useState(currentTimeStr());
  const outDate = rec.outDate || rec.fromDate || todayStr();
  const outTime = rec.outTime || '00:00';
  const duration = calculateDuration(outDate, outTime, inDate, inTime);

  return (
    <Modal
      title={`Record Leave Return (IN) — ${rec.traineeName || rec.traineeId}`}
      onClose={onClose}
      onSubmit={(e) => {
        const d = formData(e);
        onSave({ inDate, inTime, remarks: d.remarks });
      }}
      submitLabel="Confirm Return (IN)"
    >
      <div className="info-grid" style={{ marginBottom: 14 }}>
        <div className="info-item"><div className="info-k">Trainee</div><div className="info-v">{rec.traineeName || rec.traineeId}</div></div>
        <div className="info-item"><div className="info-k">Leave Type</div><div className="info-v">{rec.leaveType || 'Casual Leave'}</div></div>
        <div className="info-item"><div className="info-k">Departed At</div><div className="info-v">{fmtDate(outDate)} at {outTime}</div></div>
        <div className="info-item"><div className="info-k">Calculated Duration</div><div className="info-v" style={{ fontWeight: 700, color: 'var(--primary, #7c3aed)' }}>{duration}</div></div>
      </div>
      <div className="two-col" style={{ marginTop: 12 }}>
        <div>
          <label className="field-label">Return Date *</label>
          <input className="input" type="date" value={inDate} min={outDate} onChange={(e) => setInDate(e.target.value)} required />
        </div>
        <div>
          <label className="field-label">Return Time *</label>
          <input className="input" type="time" value={inTime} onChange={(e) => setInTime(e.target.value)} required />
        </div>
      </div>
      <label className="field-label" style={{ marginTop: 12 }}>Return Remarks (Optional)</label>
      <input className="input" name="remarks" placeholder="Return observations, health status, etc." />
    </Modal>
  );
}

/* ============ OUTING / VACATE (IN/OUT Return Tracking + QR Self-Service) ============ */
export function OutingVacate() {
  const { db, route, navigate, getTrainee, saveOutingVacate, deleteOutingRecord, refreshState, isSuper, notify } = useStore();
  const nameOf = useNameOf();
  const [tab, setTab] = useState('all'); // 'all' | 'open' | 'history'
  const [q, setQ] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [showDeparture, setShowDeparture] = useState(false);
  const [closingRec, setClosingRec] = useState(null);
  const [deletingRec, setDeletingRec] = useState(null);
  const filterId = route.params.traineeId || '';

  const lc = q.trim().toLowerCase();
  const allOutings = db.outingVacate
    .filter((o) => !filterId || o.traineeId === filterId || o.qrId === filterId)
    .filter((o) => {
      const tName = o.traineeName || nameOf(o.traineeId || o.qrId);
      if (lc && ![o.id, o.traineeId, o.qrId, tName].some((v) => String(v || '').toLowerCase().includes(lc))) {
        return false;
      }
      const dStr = String(o.outDate || o.fromDate || o.date || '').slice(0, 10);
      if (fromDate && (!dStr || dStr < fromDate)) return false;
      if (toDate && (!dStr || dStr > toDate)) return false;
      return true;
    });

  const openOutings = allOutings
    .filter((o) => !o.inTime && !o.isCompleted && o.type !== 'PERMANENT VACATE')
    .sort((a, b) => ((a.outDate || a.date) < (b.outDate || b.date) ? 1 : -1));
  const historyOutings = allOutings
    .filter((o) => o.inTime || o.isCompleted || o.type === 'PERMANENT VACATE')
    .sort((a, b) => ((a.outDate || a.date) < (b.outDate || b.date) ? 1 : -1));
  const combinedOutings = [...openOutings, ...historyOutings];

  const renderTraineeIdCell = (o) => {
    const idVal = o.traineeId || o.qrId || '—';
    return idVal !== '—' ? (
      <a className="link" title="View individual trainee outing history" onClick={() => navigate('outing-vacate', { traineeId: idVal })}>
        {idVal}
      </a>
    ) : '—';
  };

  const openRows = openOutings.map((o, idx) => [
    idx + 1,
    <strong>{o.traineeName || nameOf(o.traineeId || o.qrId)}</strong>,
    renderTraineeIdCell(o),
    o.hostel ? `${o.hostel} · Rm ${o.roomNo || '—'}` : (o.roomNo ? `Rm ${o.roomNo}` : '—'),
    <Badge status={o.type} />,
    `${fmtDate(o.outDate || o.fromDate || o.date)} ${o.outTime || ''}`.trim(),
    o.expectedReturnTime || '—',
    o.purpose || o.reason || '—',
    <span className="chip chip-amber">OUTSIDE</span>,
    <div style={{ display: 'flex', gap: 6 }}>
      <button
        className="btn btn-primary btn-xs"
        onClick={() => setClosingRec(o)}
        title="Record Return (IN)"
      >
        <Icon name="check" size={13} /> Return (IN)
      </button>
      {isSuper && (
        <button
          className="btn btn-ghost btn-xs text-danger"
          style={{ color: '#ef4444' }}
          onClick={() => setDeletingRec(o)}
          title="Delete Outing Record (Super Admin Only)"
        >
          <Icon name="trash" size={13} />
        </button>
      )}
    </div>,
  ]);

  const historyRows = historyOutings.map((o) => [
    o.id,
    <strong>{o.traineeName || nameOf(o.traineeId || o.qrId)}</strong>,
    renderTraineeIdCell(o),
    <Badge status={o.type} />,
    `${fmtDate(o.outDate || o.fromDate || o.date)}${o.outTime ? ` ${o.outTime}` : ''}`,
    o.type === 'PERMANENT VACATE' ? 'Permanent Exit' : `${fmtDate(o.inDate || o.expectedReturn)}${o.inTime ? ` ${o.inTime}` : ''}`,
    <strong>{o.duration || (o.type === 'PERMANENT VACATE' ? 'Vacated' : '—')}</strong>,
    o.purpose || o.reason || '—',
    o.remarks || '—',
    <span className="chip chip-green">COMPLETED</span>,
    ...(isSuper
      ? [
          <button
            className="btn btn-ghost btn-xs text-danger"
            style={{ color: '#ef4444' }}
            onClick={() => setDeletingRec(o)}
            title="Delete Outing Record (Super Admin Only)"
          >
            <Icon name="trash" size={13} />
          </button>,
        ]
      : []),
  ]);

  const allRows = combinedOutings.map((o) => {
    const completed = Boolean(o.inTime || o.isCompleted || o.type === 'PERMANENT VACATE');
    return [
      o.id || '—',
      <strong>{o.traineeName || nameOf(o.traineeId || o.qrId)}</strong>,
      renderTraineeIdCell(o),
      o.roomNo ? `Room ${o.roomNo}` : '—',
      <Badge status={o.type} />,
      `${fmtDate(o.outDate || o.fromDate || o.date)}${o.outTime ? ` ${o.outTime}` : ''}`,
      o.expectedReturnTime || '—',
      o.type === 'PERMANENT VACATE'
        ? 'Permanent Exit'
        : completed
        ? `${fmtDate(o.inDate || o.expectedReturn)}${o.inTime ? ` ${o.inTime}` : ''}`
        : 'Pending Return',
      o.purpose || o.reason || '—',
      <span className={`chip ${completed ? 'chip-green' : 'chip-amber'}`}>{completed ? 'OUTING IN (COMPLETED)' : 'OUTING OUT (ACTIVE)'}</span>,
      <div style={{ display: 'flex', gap: 6 }}>
        {!completed && (
          <button className="btn btn-primary btn-xs" onClick={() => setClosingRec(o)}>
            <Icon name="check" size={13} /> Return (IN)
          </button>
        )}
        {isSuper && (
          <button
            className="btn btn-ghost btn-xs text-danger"
            style={{ color: '#ef4444' }}
            onClick={() => setDeletingRec(o)}
            title="Delete Outing Record (Super Admin Only)"
          >
            <Icon name="trash" size={13} />
          </button>
        )}
      </div>,
    ];
  });

  return (
    <>
      <div className="page-head" style={{ marginBottom: 16 }}>
        <div>
          <div className="card-title">Outing & Vacate Management</div>
          <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>
            {filterId ? (
              <>Showing outing history for <strong>{filterId}</strong> — <a className="link" onClick={() => navigate('outing-vacate')}>Show all trainees</a></>
            ) : (
              'Complete Outing Out and Outing In tracking with trainee QR self-service.'
            )}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-primary" onClick={() => setShowDeparture(true)}>
            <Icon name="plus" size={16} /> Record Departure (OUT)
          </button>
          {openOutings.length > 0 && (
            <button className="btn btn-ghost" onClick={() => setClosingRec(openOutings[0])}>
              <Icon name="check" size={16} /> Record Return (IN)
            </button>
          )}
        </div>
      </div>

      <QrSelfServiceCard
        title="Outing Self-Service QR Code (Outing Out & Outing In)"
        description="Trainees scan this single QR code on their phone, confirm their Trainee ID & Name, and submit Outing Out or Outing In."
        hashRoute="#/qr/outing"
        filename="outing-self-service-qr.png"
      />

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="filter-bar">
          <input
            className="input"
            placeholder="Search by Trainee ID or Trainee Name…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <input className="input" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} title="From date" />
          <input className="input" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} title="To date" />
          {(q || fromDate || toDate || filterId) && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setQ('');
                setFromDate('');
                setToDate('');
                if (filterId) navigate('outing-vacate');
              }}
            >
              <Icon name="x" size={14} /> Clear
            </button>
          )}
        </div>
      </div>

      <div className="tabbar" style={{ marginBottom: 16 }}>
        <button className={`tab ${tab === 'all' ? 'active' : ''}`} onClick={() => setTab('all')}>
          All Outing Records ({combinedOutings.length})
        </button>
        <button className={`tab ${tab === 'open' ? 'active' : ''}`} onClick={() => setTab('open')}>
          Outing Out / Outside ({openOutings.length})
        </button>
        <button className={`tab ${tab === 'history' ? 'active' : ''}`} onClick={() => setTab('history')}>
          Outing In / History ({historyOutings.length})
        </button>
      </div>

      {tab === 'all' ? (
        <Card noPad>
          <Table
            headers={['Record ID', 'Trainee Name', 'Trainee ID', 'Room', 'Type', 'Outing Out', 'Expected Return', 'Actual Return', 'Reason / Purpose', 'Status', 'Actions']}
            rows={allRows}
            empty="No outing records found matching the filters."
          />
        </Card>
      ) : tab === 'open' ? (
        <Card noPad>
          <Table
            headers={['S.No', 'Trainee Name', 'Trainee ID', 'Hostel & Room', 'Type', 'Outing Out', 'Expected Return', 'Purpose', 'Status', 'Actions']}
            rows={openRows}
            empty="No trainees are currently outside."
          />
        </Card>
      ) : (
        <Card noPad>
          <Table
            headers={[
              'Record ID', 'Trainee Name', 'Trainee ID', 'Type', 'Outing Out', 'Outing In', 'Duration', 'Purpose', 'Remarks', 'Status',
              ...(isSuper ? ['Action'] : []),
            ]}
            rows={historyRows}
            empty="No completed outing history records found."
          />
        </Card>
      )}

      {showDeparture && (
        <OutingDepartureModal
          onClose={() => setShowDeparture(false)}
          onSave={async (data) => {
            const trainee = getTrainee(data.traineeId);
            if (!trainee) { notify('Unknown Trainee ID.'); return; }
            if (data.type !== 'PERMANENT VACATE') {
              const hasOpen = db.outingVacate.some((o) => !o.inTime && !o.isCompleted && o.type !== 'PERMANENT VACATE' && (o.traineeId === trainee.traineeId || (o.qrId && o.qrId === trainee.qrId)));
              if (hasOpen) { notify(`${trainee.name} is already outside. Please record return first.`); return; }
            }

            let savedOnBackend = false;
            try {
              const res = await api('/api/records/outing/out', {
                method: 'POST',
                body: {
                  traineeId: trainee.traineeId || trainee.qrId,
                  outDate: data.outDate,
                  outTime: data.outTime,
                  expectedReturnTime: data.expectedReturnTime,
                  purpose: data.purpose,
                  reason: data.purpose,
                  remarks: data.remarks,
                },
              });
              savedOnBackend = Boolean(res?.ok);
            } catch (e) {
              if (e.status && e.status < 500) {
                notify(e.message || 'Could not record outing departure.');
                return;
              }
            }

            if (savedOnBackend) {
              await refreshState();
            } else {
              saveOutingVacate({
                traineeId: trainee.traineeId || '',
                qrId: trainee.qrId || '',
                traineeName: trainee.name,
                hostel: trainee.hostel || '',
                roomNo: trainee.roomNo || '',
                type: data.type,
                purpose: data.purpose,
                reason: data.purpose,
                outDate: data.outDate,
                outTime: data.outTime,
                expectedReturnTime: data.expectedReturnTime || '',
                date: data.outDate,
                fromDate: data.outDate,
                isCompleted: data.type === 'PERMANENT VACATE',
                status: 'APPROVED',
                remarks: data.remarks,
              });
            }

            notify(`Departure recorded: ${trainee.name} is now marked ${data.type}.`);
            setShowDeparture(false);
          }}
        />
      )}

      {closingRec && (
        <OutingReturnModal
          rec={closingRec}
          onClose={() => setClosingRec(null)}
          onSave={async ({ inDate, inTime, remarks }) => {
            const outDate = closingRec.outDate || closingRec.fromDate || closingRec.date || todayStr();
            const outTime = closingRec.outTime || '00:00';
            const duration = calculateDuration(outDate, outTime, inDate, inTime);

            let savedOnBackend = false;
            try {
              const res = await api('/api/records/outing/in', {
                method: 'POST',
                body: {
                  id: closingRec.id,
                  traineeId: closingRec.traineeId || closingRec.qrId,
                  inDate,
                  inTime,
                  remarks,
                },
              });
              savedOnBackend = Boolean(res?.ok);
            } catch (e) {
              if (e.status && e.status < 500) {
                notify(e.message || 'Could not record outing return.');
                return;
              }
            }

            if (savedOnBackend) {
              await refreshState();
            } else {
              saveOutingVacate(
                {
                  ...closingRec,
                  inDate,
                  inTime,
                  duration,
                  isCompleted: true,
                  expectedReturn: inDate,
                  remarks: remarks ? (closingRec.remarks ? `${closingRec.remarks}; ${remarks}` : remarks) : closingRec.remarks,
                },
                closingRec.id
              );
            }

            notify(`Return recorded for ${closingRec.traineeName || 'Trainee'}. Duration: ${duration}. Status restored to ACTIVE.`);
            setClosingRec(null);
          }}
        />
      )}

      {deletingRec && (
        <DeleteRecordConfirmModal
          record={deletingRec}
          recordType="Outing / Vacate"
          onClose={() => setDeletingRec(null)}
          onConfirm={deleteOutingRecord}
        />
      )}
    </>
  );
}

function OutingDepartureModal({ onClose, onSave }) {
  const [selectedTrainee, setSelectedTrainee] = useState(null);
  const [outDate, setOutDate] = useState(todayStr());
  const [outTime, setOutTime] = useState(currentTimeStr());
  const [expectedReturnTime, setExpectedReturnTime] = useState('');
  const [type, setType] = useState('OUTING');

  return (
    <Modal
      title="Record Departure (OUT)"
      onClose={onClose}
      onSubmit={(e) => {
        const d = formData(e);
        onSave({ ...d, outDate, outTime, expectedReturnTime, type, purpose: d.purpose || d.reason || 'Outing' });
      }}
      submitLabel="Confirm Departure (OUT)"
    >
      <TraineeField onSelect={setSelectedTrainee} />
      <div className="two-col" style={{ marginTop: 12 }}>
        <div>
          <label className="field-label">Departure Date *</label>
          <input className="input" type="date" value={outDate} onChange={(e) => setOutDate(e.target.value)} required />
        </div>
        <div>
          <label className="field-label">Departure Time *</label>
          <input className="input" type="time" value={outTime} onChange={(e) => setOutTime(e.target.value)} required />
        </div>
      </div>
      <div className="two-col" style={{ marginTop: 12 }}>
        <div>
          <label className="field-label">Expected Return Time</label>
          <input className="input" type="time" name="expectedReturnTime" value={expectedReturnTime} onChange={(e) => setExpectedReturnTime(e.target.value)} />
        </div>
        <div>
          <label className="field-label">Trip Type *</label>
          <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="OUTING">OUTING (Short trip, same or next day)</option>
            <option value="TEMPORARY VACATE">TEMPORARY VACATE (Hometown visit)</option>
            <option value="PERMANENT VACATE">PERMANENT VACATE (Leaving hostel permanently)</option>
          </select>
        </div>
      </div>
      <label className="field-label" style={{ marginTop: 12 }}>Purpose / Destination *</label>
      <input className="input" name="purpose" placeholder="e.g. Market visit / Doctor appointment" required />
      <label className="field-label" style={{ marginTop: 12 }}>Remarks (Optional)</label>
      <input className="input" name="remarks" placeholder="Optional notes or contact details" />
    </Modal>
  );
}

function OutingReturnModal({ rec, onClose, onSave }) {
  const [inDate, setInDate] = useState(todayStr());
  const [inTime, setInTime] = useState(currentTimeStr());
  const outDate = rec.outDate || rec.fromDate || rec.date || todayStr();
  const outTime = rec.outTime || '00:00';
  const duration = calculateDuration(outDate, outTime, inDate, inTime);

  return (
    <Modal
      title={`Record Return (IN) — ${rec.traineeName || rec.traineeId}`}
      onClose={onClose}
      onSubmit={(e) => {
        const d = formData(e);
        onSave({ inDate, inTime, remarks: d.remarks });
      }}
      submitLabel="Confirm Return (IN)"
    >
      <div className="info-grid" style={{ marginBottom: 14 }}>
        <div className="info-item"><div className="info-k">Trainee</div><div className="info-v">{rec.traineeName || rec.traineeId}</div></div>
        <div className="info-item"><div className="info-k">Trip Type</div><div className="info-v">{rec.type}</div></div>
        <div className="info-item"><div className="info-k">Departed At</div><div className="info-v">{fmtDate(outDate)} at {outTime}</div></div>
        <div className="info-item"><div className="info-k">Calculated Duration</div><div className="info-v" style={{ fontWeight: 700, color: 'var(--primary, #7c3aed)' }}>{duration}</div></div>
      </div>
      <div className="two-col" style={{ marginTop: 12 }}>
        <div>
          <label className="field-label">Return Date *</label>
          <input className="input" type="date" value={inDate} min={outDate} onChange={(e) => setInDate(e.target.value)} required />
        </div>
        <div>
          <label className="field-label">Return Time *</label>
          <input className="input" type="time" value={inTime} onChange={(e) => setInTime(e.target.value)} required />
        </div>
      </div>
      <label className="field-label" style={{ marginTop: 12 }}>Return Remarks (Optional)</label>
      <input className="input" name="remarks" placeholder="Any return observations..." />
    </Modal>
  );
}

/* ============ RESIGNATION ============ */
export function Resignation() {
  const { db, route, getTrainee, saveResignation, deleteResignationRecord, isSuper, notify } = useStore();
  const nameOf = useNameOf();
  const [edit, setEdit] = useState(undefined);
  const [deletingRec, setDeletingRec] = useState(null);
  const filterId = route.params.traineeId || '';
  const rows = db.resignations.filter((r) => !filterId || r.traineeId === filterId)
    .sort((a, b) => (a.resignationDate < b.resignationDate ? 1 : -1))
    .map((r) => [
      r.id, r.traineeId, nameOf(r.traineeId), fmtDate(r.resignationDate), fmtDate(r.lastWorkingDate), r.reason,
      <div style={{ display: 'flex', gap: 6 }}>
        <button className="btn btn-ghost btn-xs" onClick={() => setEdit(r)}><Icon name="edit" size={13} /> Edit</button>
        {isSuper && (
          <button
            className="btn btn-ghost btn-xs text-danger"
            style={{ color: '#ef4444' }}
            onClick={() => setDeletingRec(r)}
            title="Delete Resignation Record (Super Admin Only)"
          >
            <Icon name="trash" size={13} /> Delete
          </button>
        )}
      </div>,
    ]);
  return (
    <>
      <RecordsPage subtitle="Resignation records — the trainee master record is always retained" addLabel="Add Resignation" onAdd={() => setEdit(null)}
        headers={['ID', 'Trainee ID', 'Name', 'Resignation Date', 'Last Working Date', 'Reason', '']} rows={rows} filterId={filterId} clearView="resignation" empty="No resignation records found." />
      {edit !== undefined && (
        <Modal title={edit ? 'Edit Resignation' : 'Add Resignation'} onClose={() => setEdit(undefined)}
          onSubmit={(e) => {
            const data = normalize(formData(e));
            if (!getTrainee(data.traineeId)) { notify('Unknown Trainee ID.'); return; }
            saveResignation({ ...data, status: edit ? (edit.status || 'APPROVED') : 'APPROVED' }, edit && edit.id);
            notify('Resignation record saved.');
            setEdit(undefined);
          }}>
          <TraineeField defaultValue={edit ? edit.traineeId : filterId} />
          <div className="two-col" style={{ marginTop: 12 }}>
            <div><label className="field-label">Resignation Date</label><input className="input" type="date" name="resignationDate" defaultValue={edit ? edit.resignationDate : todayStr()} required /></div>
            <div><label className="field-label">Last Working Date</label><input className="input" type="date" name="lastWorkingDate" defaultValue={edit ? edit.lastWorkingDate : todayStr()} required /></div>
          </div>
          <label className="field-label" style={{ marginTop: 12 }}>Reason</label>
          <input className="input" name="reason" defaultValue={edit ? edit.reason : ''} />
          <label className="field-label" style={{ marginTop: 12 }}>Remarks</label>
          <input className="input" name="remarks" defaultValue={edit ? edit.remarks : ''} />
        </Modal>
      )}
      {deletingRec && (
        <DeleteRecordConfirmModal
          record={{ ...deletingRec, traineeName: nameOf(deletingRec.traineeId) }}
          recordType="Resignation"
          onClose={() => setDeletingRec(null)}
          onConfirm={deleteResignationRecord}
        />
      )}
    </>
  );
}

/* ============ REMARKS / COMPLAINTS (+ QR Self-Service) ============ */
export function Remarks() {
  const { db, route, navigate, session, getTrainee, saveRemark, refreshState, notify } = useStore();
  const nameOf = useNameOf();
  const [edit, setEdit] = useState(undefined);
  const [viewingAttachment, setViewingAttachment] = useState(null);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const filterId = route.params.traineeId || '';

  const lc = q.trim().toLowerCase();
  const filtered = db.remarks
    .filter((r) => !filterId || r.traineeId === filterId || r.qrId === filterId)
    .filter((r) => {
      const tName = r.traineeName || nameOf(r.traineeId || r.qrId);
      const cid = r.complaintId || r.id || '';
      if (
        lc &&
        ![cid, r.id, r.traineeId, r.qrId, tName, r.category, r.text, r.description]
          .some((v) => String(v || '').toLowerCase().includes(lc))
      ) {
        return false;
      }
      if (statusFilter && String(r.status || 'OPEN').toUpperCase() !== statusFilter) return false;
      if (typeFilter && String(r.type || 'REMARK').toUpperCase() !== typeFilter) return false;
      const dStr = String(r.date || '').slice(0, 10);
      if (fromDate && (!dStr || dStr < fromDate)) return false;
      if (toDate && (!dStr || dStr > toDate)) return false;
      return true;
    })
    .sort((a, b) => (a.date < b.date ? 1 : -1));

  const rows = filtered.map((r) => [
    <strong>{r.complaintId || r.id}</strong>,
    r.traineeId || '—',
    r.traineeName || nameOf(r.traineeId),
    fmtDate(r.date),
    <Badge status={r.type} />,
    r.category || '—',
    r.description || r.text || '—',
    r.attachment ? (
      <button type="button" className="btn btn-ghost btn-xs" onClick={() => setViewingAttachment(r)}>
        <Icon name="eye" size={13} /> View
      </button>
    ) : (
      <span className="muted">—</span>
    ),
    r.resolutionRemarks || r.actionTaken || '—',
    <Badge status={String(r.status || 'OPEN').toUpperCase()} />,
    r.reportedBy || '—',
    <button className="btn btn-ghost btn-xs" onClick={() => setEdit(r)}><Icon name="edit" size={13} /> Manage</button>,
  ]);

  return (
    <>
      <QrSelfServiceCard
        title="Complaint Self-Service QR Code"
        description="Trainees scan this QR code on their phone, verify their Trainee ID & Name, and submit hostel complaints directly."
        hashRoute="#/qr/complaint"
        filename="complaint-self-service-qr.png"
      />

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="filter-bar">
          <input
            className="input"
            placeholder="Search by Complaint ID, Trainee ID, or Trainee Name…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <select className="input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All Statuses</option>
            {COMPLAINT_STATUSES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <select className="input" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">All Types</option>
            <option value="COMPLAINT">COMPLAINT</option>
            <option value="REMARK">REMARK</option>
          </select>
          <input className="input" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} title="From date" />
          <input className="input" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} title="To date" />
          {(q || statusFilter || typeFilter || fromDate || toDate || filterId) && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setQ('');
                setStatusFilter('');
                setTypeFilter('');
                setFromDate('');
                setToDate('');
                if (filterId) navigate('remarks');
              }}
            >
              <Icon name="x" size={14} /> Clear
            </button>
          )}
        </div>
      </div>

      <RecordsPage
        subtitle="Full complaint and remark history, newest first"
        addLabel="Add Remark / Complaint"
        onAdd={() => setEdit(null)}
        headers={['ID', 'Trainee ID', 'Name', 'Date', 'Type', 'Category', 'Description', 'Attachment', 'Resolution Remarks', 'Status', 'Reported By', '']}
        rows={rows}
        filterId={filterId}
        clearView="remarks"
        empty="No remarks or complaints recorded."
      />

      {viewingAttachment && (
        <Modal title={`Attachment — ${viewingAttachment.complaintId || viewingAttachment.id}`} onClose={() => setViewingAttachment(null)}>
          {String(viewingAttachment.attachment).startsWith('data:image/') || /^https?:\/\/.*\.(png|jpg|jpeg|webp|gif)/i.test(viewingAttachment.attachment) ? (
            <img
              src={viewingAttachment.attachment}
              alt={viewingAttachment.attachmentName || 'Complaint Attachment'}
              style={{ maxWidth: '100%', maxHeight: 420, borderRadius: 8, display: 'block', margin: '0 auto' }}
            />
          ) : (
            <div style={{ textAlign: 'center', padding: 16 }}>
              <p className="muted">{viewingAttachment.attachmentName || 'Attachment file'}</p>
              <a className="btn btn-primary" href={viewingAttachment.attachment} download={viewingAttachment.attachmentName || 'attachment'}>
                <Icon name="download" size={15} /> Download Attachment
              </a>
            </div>
          )}
        </Modal>
      )}

      {edit !== undefined && (
        <Modal
          title={edit ? `Manage ${edit.complaintId || edit.id}` : 'Add Remark / Complaint'}
          onClose={() => setEdit(undefined)}
          submitLabel={savingEdit ? 'Saving…' : 'Save'}
          submitDisabled={savingEdit}
          onSubmit={async (e) => {
            if (savingEdit) return;
            const data = normalize(formData(e));
            if (!getTrainee(data.traineeId)) { notify('Unknown Trainee ID.'); return; }
            setSavingEdit(true);
            try {
              if (edit && edit.id) {
                let updatedViaApi = false;
                try {
                  const res = await api(`/api/records/complaints/${encodeURIComponent(edit.id)}`, {
                    method: 'PUT',
                    body: {
                      status: data.status,
                      resolutionRemarks: data.actionTaken,
                      actionTaken: data.actionTaken,
                      text: data.text,
                      category: data.category,
                    },
                  });
                  updatedViaApi = Boolean(res?.ok);
                } catch (err) {
                  if (err.status && err.status !== 404 && err.status < 500) {
                    notify(err.message || 'Failed to update complaint.');
                    setSavingEdit(false);
                    return;
                  }
                }
                if (updatedViaApi) {
                  await refreshState();
                } else {
                  const nextHistory = [
                    ...(Array.isArray(edit.history) ? edit.history : []),
                    {
                      status: data.status,
                      remarks: data.actionTaken || `Status updated to ${data.status}`,
                      updatedBy: session?.name || 'Admin',
                      updatedAt: new Date().toISOString(),
                    },
                  ];
                  saveRemark(
                    {
                      ...edit,
                      ...data,
                      description: data.text,
                      resolutionRemarks: data.actionTaken,
                      history: nextHistory,
                    },
                    edit.id
                  );
                }
                notify('Complaint / remark updated.');
              } else {
                const nextHistory = [
                  {
                    status: data.status || 'OPEN',
                    remarks: 'Created by staff',
                    updatedBy: session?.name || 'Admin',
                    updatedAt: new Date().toISOString(),
                  },
                ];
                saveRemark({ ...data, description: data.text, resolutionRemarks: data.actionTaken, history: nextHistory });
                notify('Remark / complaint saved.');
              }
              setEdit(undefined);
            } finally {
              setSavingEdit(false);
            }
          }}
        >
          <TraineeField defaultValue={edit ? edit.traineeId : filterId} />
          <div className="two-col" style={{ marginTop: 12 }}>
            <div><label className="field-label">Date</label><input className="input" type="date" name="date" defaultValue={edit ? edit.date : todayStr()} required /></div>
            <div><label className="field-label">Type</label>
              <select className="input" name="type" defaultValue={edit ? edit.type : 'COMPLAINT'}><option>COMPLAINT</option><option>REMARK</option></select>
            </div>
          </div>
          <label className="field-label" style={{ marginTop: 12 }}>Category</label>
          <input className="input" name="category" defaultValue={edit ? (edit.category || '') : ''} />
          <label className="field-label" style={{ marginTop: 12 }}>Remark / Complaint Description</label>
          <textarea className="input" name="text" rows={3} defaultValue={edit ? (edit.description || edit.text) : ''} required />
          <label className="field-label" style={{ marginTop: 12 }}>Resolution Remarks / Action Taken</label>
          <input className="input" name="actionTaken" defaultValue={edit ? (edit.resolutionRemarks || edit.actionTaken || '') : ''} />
          <div className="two-col" style={{ marginTop: 12 }}>
            <div><label className="field-label">Status</label>
              <select className="input" name="status" defaultValue={edit ? String(edit.status || 'OPEN').toUpperCase() : 'OPEN'}>
                {COMPLAINT_STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div><label className="field-label">Reported By</label><input className="input" name="reportedBy" defaultValue={edit ? edit.reportedBy : session.name} required /></div>
          </div>
          {edit && Array.isArray(edit.history) && edit.history.length > 0 && (
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
              <div className="field-label" style={{ marginBottom: 6 }}>Complaint History</div>
              <div style={{ maxHeight: 140, overflowY: 'auto', fontSize: 12 }}>
                {edit.history.map((h, i) => (
                  <div key={i} style={{ padding: '4px 0', borderBottom: '1px dashed var(--border)' }}>
                    <strong>{h.status}</strong> — {h.remarks || 'Updated'} <span className="muted">({h.updatedBy || 'System'}{h.updatedAt ? ` · ${fmtDate(h.updatedAt)}` : ''})</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
