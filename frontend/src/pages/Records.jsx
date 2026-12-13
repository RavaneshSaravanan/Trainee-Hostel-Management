import { useState } from 'react';
import { useStore } from '../store.jsx';
import { COMPLAINT_STATUSES } from '../data/constants.js';
import { Badge, Card, Icon, Modal, Table, formData } from '../components/ui.jsx';
import QrSelfServiceCard from '../components/QrSelfServiceCard.jsx';
import { fmtDate, todayStr } from '../utils/dates.js';
import { api } from '../utils/api.js';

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
