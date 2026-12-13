import { useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from '../store.jsx';
import { Badge, Card, Icon, Modal, Table, formData } from './ui.jsx';
import QrSelfServiceCard from './QrSelfServiceCard.jsx';
import { currentTimeStr, fmtDate, todayStr } from '../utils/dates.js';
import { api } from '../utils/api.js';
import { getEffectiveApplicationStatus } from '../utils/applicationStatus.js';

const PAGE_SIZE = 20;

export default function ApplicationManagementBoard({
  mode, // 'outing' | 'leave' | 'permanent-vacate'
  pageTitle,
  pageSubtitle,
  apiSlug,
  qrTitle,
  qrDescription = 'Scan this QR code to submit your application.',
  appRoute,
  qrFilename,
  kpiCards, // [{ key, label, color, icon }]
  statusOptions, // [{ value, label }]
  createButtonLabel,
}) {
  const { db, route, navigate, getTrainee, refreshState, isSuper, notify } = useStore();
  const filterTraineeId = route.params.traineeId || '';

  const [records, setRecords] = useState([]);
  const [stats, setStats] = useState({});
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const [viewRec, setViewRec] = useState(null);
  const [approveRec, setApproveRec] = useState(null);
  const [rejectRec, setRejectRec] = useState(null);
  const [departRec, setDepartRec] = useState(null);
  const [returnRec, setReturnRec] = useState(null);
  const [finalizeRec, setFinalizeRec] = useState(null);
  const [actualDateRec, setActualDateRec] = useState(null);
  const [deleteRec, setDeleteRec] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const isPermanentVacate = mode === 'permanent-vacate';

  const fetchApplications = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (q.trim()) qs.set('q', q.trim());
      if (statusFilter) qs.set('status', statusFilter);
      if (fromDate) qs.set('from', fromDate);
      if (toDate) qs.set('to', toDate);
      if (filterTraineeId) qs.set('traineeId', filterTraineeId);
      const res = await api(`/api/${apiSlug}?${qs.toString()}`);
      if (res && res.ok) {
        setRecords(Array.isArray(res.records) ? res.records : []);
        setStats(res.stats || {});
      }
    } catch {
      // Fallback safely to synchronized store records if API is temporarily offline
      const matchTypes =
        mode === 'leave'
          ? ['LEAVE', 'TEMPORARY VACATE']
          : mode === 'permanent-vacate'
          ? ['PERMANENT VACATE']
          : ['OUTING'];
      const fallback = (db.outingVacate || [])
        .filter((r) => matchTypes.includes(r.type))
        .map((r) => ({ ...r, effectiveStatus: getEffectiveApplicationStatus(r) }));
      setRecords(fallback);
    } finally {
      setLoading(false);
    }
  }, [apiSlug, mode, q, statusFilter, fromDate, toDate, filterTraineeId, db.outingVacate]);

  useEffect(() => {
    fetchApplications();
  }, [fetchApplications]);

  useEffect(() => {
    setPage(1);
  }, [q, statusFilter, fromDate, toDate, filterTraineeId]);

  const totalPages = Math.max(1, Math.ceil(records.length / PAGE_SIZE));
  const pagedRecords = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return records.slice(start, start + PAGE_SIZE);
  }, [records, page]);

  const handleAction = async (url, method = 'PATCH', body = {}, successMsg = 'Updated.') => {
    if (actionBusy) return false;
    setActionBusy(true);
    try {
      const res = await api(url, { method, body });
      notify(res.message || successMsg);
      await Promise.all([fetchApplications(), refreshState()]);
      return true;
    } catch (err) {
      notify(err.message || 'Action failed.');
      return false;
    } finally {
      setActionBusy(false);
    }
  };

  const rows = pagedRecords.map((rec) => {
    const st = rec.effectiveStatus || getEffectiveApplicationStatus(rec);
    const tid = rec.traineeId || rec.qrId || '—';
    const appDate = rec.applicationDate || rec.date || '';
    const reqDate = rec.requestedVacateDate || rec.outDate || rec.fromDate || '';
    const retCell = isPermanentVacate
      ? rec.actualVacateDate
        ? fmtDate(rec.actualVacateDate)
        : '—'
      : rec.inDate
      ? `${fmtDate(rec.inDate)}${rec.inTime ? ` ${rec.inTime}` : ''}`
      : rec.expectedReturnDate || rec.expectedReturn
      ? `Exp: ${fmtDate(rec.expectedReturnDate || rec.expectedReturn)}${rec.expectedReturnTime ? ` ${rec.expectedReturnTime}` : ''}`
      : rec.expectedReturnTime || '—';

    return [
      <strong>{rec.id || '—'}</strong>,
      tid !== '—' ? (
        <a
          className="link"
          onClick={() => navigate(mode, { traineeId: tid })}
          title={`Filter ${pageTitle} by ${tid}`}
        >
          {tid}
        </a>
      ) : (
        '—'
      ),
      <strong>{rec.traineeName || '—'}</strong>,
      appDate ? fmtDate(appDate) : '—',
      reqDate ? `${fmtDate(reqDate)}${!isPermanentVacate && rec.outTime ? ` ${rec.outTime}` : ''}` : '—',
      retCell,
      <Badge status={st} />,
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-ghost btn-xs" onClick={() => setViewRec(rec)}>
          <Icon name="eye" size={13} /> View
        </button>
        {st === 'PENDING' && (
          <button
            type="button"
            className="btn btn-primary btn-xs"
            onClick={() => setApproveRec(rec)}
          >
            <Icon name="check" size={13} /> Approve
          </button>
        )}
        {['PENDING', 'APPROVED'].includes(st) && (
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            style={{ color: '#dc2626' }}
            onClick={() => setRejectRec(rec)}
          >
            <Icon name="x" size={13} /> Reject
          </button>
        )}
        {!isPermanentVacate && st === 'APPROVED' && (
          <button
            type="button"
            className="btn btn-primary btn-xs"
            onClick={() => setDepartRec(rec)}
          >
            Mark Departed
          </button>
        )}
        {!isPermanentVacate && ['OUTSIDE', 'ON LEAVE', 'OVERDUE'].includes(st) && (
          <button
            type="button"
            className="btn btn-primary btn-xs"
            onClick={() => setReturnRec(rec)}
          >
            <Icon name="check" size={13} /> Mark Returned
          </button>
        )}
        {isPermanentVacate && st === 'APPROVED' && (
          <button
            type="button"
            className="btn btn-primary btn-xs"
            onClick={() => setFinalizeRec(rec)}
          >
            <Icon name="check" size={13} /> Confirm Final Vacate
          </button>
        )}
        {isPermanentVacate && ['APPROVED', 'COMPLETED'].includes(st) && (
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={() => setActualDateRec(rec)}
            title="Update Actual Vacate Date"
          >
            <Icon name="calendar" size={13} /> Actual Date
          </button>
        )}
        {isSuper && (
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            style={{ color: '#ef4444' }}
            onClick={() => setDeleteRec(rec)}
            title="Delete record (Super Admin only)"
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
          <div className="card-title">{pageTitle}</div>
          <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>
            {filterTraineeId ? (
              <>
                Showing records for <strong>{filterTraineeId}</strong> —{' '}
                <a className="link" onClick={() => navigate(mode)}>
                  Show all trainees
                </a>
              </>
            ) : (
              pageSubtitle
            )}
          </div>
        </div>
        {createButtonLabel && (
          <button type="button" className="btn btn-primary" onClick={() => setShowCreate(true)}>
            <Icon name="plus" size={16} /> {createButtonLabel}
          </button>
        )}
      </div>

      {/* Module KPI Summary Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: 12,
          marginBottom: 16,
        }}
      >
        {kpiCards.map((c) => (
          <div
            key={c.key}
            className="card kpi-card"
            style={{ borderLeft: `4px solid ${c.color}`, padding: '12px 14px' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="kpi-label" style={{ fontSize: 11.5 }}>{c.label}</span>
              <span style={{ color: c.color }}><Icon name={c.icon} size={15} /></span>
            </div>
            <div className="kpi-value" style={{ fontSize: 22, marginTop: 4, color: c.color }}>
              {stats[c.key] ?? 0}
            </div>
          </div>
        ))}
      </div>

      {/* Dedicated Module QR Code Card */}
      <QrSelfServiceCard
        title={qrTitle}
        description={qrDescription}
        appRoute={appRoute}
        filename={qrFilename}
        allowRegenerate
      />

      {/* Search & Filters Bar */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="filter-bar">
          <input
            className="input"
            placeholder="Search by Application ID, Trainee ID, or Trainee Name…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <select className="input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All Statuses</option>
            {statusOptions.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <input className="input" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} title="From date" />
          <input className="input" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} title="To date" />
          {(q || statusFilter || fromDate || toDate || filterTraineeId) && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setQ('');
                setStatusFilter('');
                setFromDate('');
                setToDate('');
                if (filterTraineeId) navigate(mode);
              }}
            >
              <Icon name="x" size={14} /> Clear
            </button>
          )}
        </div>
      </div>

      {/* Applications Table */}
      <Card noPad>
        {loading && records.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center' }} className="muted">
            Loading applications…
          </div>
        ) : (
          <Table
            headers={[
              'Application ID',
              'Trainee ID',
              'Trainee Name',
              'Application Date',
              isPermanentVacate ? 'Requested Vacate Date' : 'Requested Date',
              isPermanentVacate ? 'Actual Vacate Date' : 'Return Date',
              'Status',
              'Actions',
            ]}
            rows={rows}
            empty={`No ${pageTitle.toLowerCase()} records found matching the active filters.`}
          />
        )}
      </Card>

      {totalPages > 1 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 }}>
          <span className="muted" style={{ fontSize: 13 }}>
            Page {page} of {totalPages} ({records.length} records)
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-ghost btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              Previous
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
              Next
            </button>
          </div>
        </div>
      )}

      {/* VIEW APPLICATION DETAILS MODAL */}
      {viewRec && (
        <Modal title={`Application Details — ${viewRec.id}`} onClose={() => setViewRec(null)}>
          <div className="info-grid" style={{ marginBottom: 14 }}>
            <div className="info-item"><div className="info-k">Trainee Name</div><div className="info-v">{viewRec.traineeName || '—'}</div></div>
            <div className="info-item"><div className="info-k">Trainee ID</div><div className="info-v">{viewRec.traineeId || viewRec.qrId || '—'}</div></div>
            <div className="info-item"><div className="info-k">Hostel & Room</div><div className="info-v">{viewRec.hostel || '—'} {viewRec.roomNo ? `(Rm ${viewRec.roomNo})` : ''}</div></div>
            <div className="info-item"><div className="info-k">Current Status</div><div className="info-v"><Badge status={viewRec.effectiveStatus || getEffectiveApplicationStatus(viewRec)} /></div></div>
            <div className="info-item"><div className="info-k">Application Date</div><div className="info-v">{fmtDate(viewRec.applicationDate || viewRec.date)}</div></div>
            <div className="info-item"><div className="info-k">Contact Number</div><div className="info-v">{viewRec.contactNumber || '—'}</div></div>

            {isPermanentVacate ? (
              <>
                <div className="info-item"><div className="info-k">Requested Vacate Date</div><div className="info-v">{fmtDate(viewRec.requestedVacateDate || viewRec.outDate || viewRec.fromDate)}</div></div>
                <div className="info-item"><div className="info-k">Actual Vacate Date</div><div className="info-v">{viewRec.actualVacateDate ? fmtDate(viewRec.actualVacateDate) : 'Pending Finalization'}</div></div>
                <div className="info-item" style={{ gridColumn: '1 / -1' }}><div className="info-k">Forwarding Address</div><div className="info-v">{viewRec.forwardingAddress || viewRec.destination || '—'}</div></div>
              </>
            ) : (
              <>
                <div className="info-item"><div className="info-k">{mode === 'leave' ? 'Leave Start Date & Time' : 'Outing Date & Time'}</div><div className="info-v">{fmtDate(viewRec.outDate || viewRec.fromDate)} {viewRec.outTime || ''}</div></div>
                <div className="info-item"><div className="info-k">Expected Return</div><div className="info-v">{fmtDate(viewRec.expectedReturnDate || viewRec.expectedReturn)} {viewRec.expectedReturnTime || ''}</div></div>
                <div className="info-item"><div className="info-k">{mode === 'leave' ? 'Destination / Address' : 'Destination'}</div><div className="info-v">{viewRec.destination || '—'}</div></div>
                <div className="info-item"><div className="info-k">Actual Return</div><div className="info-v">{viewRec.inDate ? `${fmtDate(viewRec.inDate)} ${viewRec.inTime || ''}` : 'Not Returned Yet'}</div></div>
                {viewRec.duration && <div className="info-item"><div className="info-k">Duration</div><div className="info-v">{viewRec.duration}</div></div>}
              </>
            )}
            <div className="info-item" style={{ gridColumn: '1 / -1' }}><div className="info-k">{mode === 'outing' ? 'Purpose of Outing' : 'Reason'}</div><div className="info-v">{viewRec.purpose || viewRec.reason || '—'}</div></div>
            {viewRec.remarks && <div className="info-item" style={{ gridColumn: '1 / -1' }}><div className="info-k">Remarks</div><div className="info-v">{viewRec.remarks}</div></div>}
            {viewRec.approvedBy && (
              <div className="info-item"><div className="info-k">Approved By</div><div className="info-v">{viewRec.approvedBy} {viewRec.approvedAt ? `· ${fmtDate(viewRec.approvedAt)}` : ''}</div></div>
            )}
            {viewRec.rejectedBy && (
              <div className="info-item"><div className="info-k">Rejected By</div><div className="info-v">{viewRec.rejectedBy} · {viewRec.rejectionReason || ''}</div></div>
            )}
          </div>

          {Array.isArray(viewRec.statusHistory) && viewRec.statusHistory.length > 0 && (
            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
              <div className="field-label" style={{ marginBottom: 6 }}>Status History</div>
              <div style={{ maxHeight: 160, overflowY: 'auto', fontSize: 12.5 }}>
                {viewRec.statusHistory.map((h, i) => (
                  <div key={i} style={{ padding: '5px 0', borderBottom: '1px dashed var(--border)' }}>
                    <Badge status={h.status} /> <strong>{h.action}</strong> — {h.remarks || 'Updated'}{' '}
                    <span className="muted">({h.updatedBy || 'System'}{h.updatedAt ? ` · ${fmtDate(h.updatedAt)}` : ''})</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Modal>
      )}

      {/* APPROVE CONFIRMATION MODAL */}
      {approveRec && (
        <Modal
          title={`Approve Application — ${approveRec.id}`}
          onClose={() => setApproveRec(null)}
          submitLabel={actionBusy ? 'Approving…' : 'Confirm Approval'}
          submitDisabled={actionBusy}
          onSubmit={async (e) => {
            const d = formData(e);
            const ok = await handleAction(`/api/${apiSlug}/${encodeURIComponent(approveRec.id)}/approve`, 'PATCH', { remarks: d.remarks });
            if (ok) setApproveRec(null);
          }}
        >
          <p style={{ marginTop: 0, fontSize: 14 }}>
            Approve application <strong>{approveRec.id}</strong> for <strong>{approveRec.traineeName}</strong> ({approveRec.traineeId})?
          </p>
          <label className="field-label">Approval Note (Optional)</label>
          <input className="input" name="remarks" placeholder="Optional approval note…" />
        </Modal>
      )}

      {/* REJECT MODAL */}
      {rejectRec && (
        <Modal
          title={`Reject Application — ${rejectRec.id}`}
          onClose={() => setRejectRec(null)}
          submitLabel={actionBusy ? 'Rejecting…' : 'Confirm Rejection'}
          submitDisabled={actionBusy}
          onSubmit={async (e) => {
            const d = formData(e);
            const ok = await handleAction(`/api/${apiSlug}/${encodeURIComponent(rejectRec.id)}/reject`, 'PATCH', { reason: d.reason });
            if (ok) setRejectRec(null);
          }}
        >
          <p style={{ marginTop: 0, fontSize: 14 }}>
            Reject application <strong>{rejectRec.id}</strong> for <strong>{rejectRec.traineeName}</strong>?
          </p>
          <label className="field-label">Rejection Reason *</label>
          <textarea className="input" name="reason" rows={3} required placeholder="Enter reason for rejection…" />
        </Modal>
      )}

      {/* MARK DEPARTED MODAL */}
      {departRec && !isPermanentVacate && (
        <Modal
          title={`Mark as Departed — ${departRec.traineeName}`}
          onClose={() => setDepartRec(null)}
          submitLabel={actionBusy ? 'Updating…' : 'Confirm Departure'}
          submitDisabled={actionBusy}
          onSubmit={async (e) => {
            const d = formData(e);
            const ok = await handleAction(`/api/${apiSlug}/${encodeURIComponent(departRec.id)}/depart`, 'PATCH', d);
            if (ok) setDepartRec(null);
          }}
        >
          <div className="two-col">
            <div>
              <label className="field-label">Departure Date *</label>
              <input className="input" type="date" name="outDate" defaultValue={departRec.outDate || todayStr()} required />
            </div>
            <div>
              <label className="field-label">Departure Time *</label>
              <input className="input" type="time" name="outTime" defaultValue={departRec.outTime || currentTimeStr()} required />
            </div>
          </div>
          <label className="field-label" style={{ marginTop: 12 }}>Departure Remarks (Optional)</label>
          <input className="input" name="remarks" placeholder="Gate check notes…" />
        </Modal>
      )}

      {/* MARK RETURNED MODAL */}
      {returnRec && !isPermanentVacate && (
        <Modal
          title={`Mark as Returned — ${returnRec.traineeName}`}
          onClose={() => setReturnRec(null)}
          submitLabel={actionBusy ? 'Updating…' : 'Confirm Return'}
          submitDisabled={actionBusy}
          onSubmit={async (e) => {
            const d = formData(e);
            const ok = await handleAction(`/api/${apiSlug}/${encodeURIComponent(returnRec.id)}/return`, 'PATCH', d);
            if (ok) setReturnRec(null);
          }}
        >
          <div className="two-col">
            <div>
              <label className="field-label">Actual Return Date *</label>
              <input className="input" type="date" name="inDate" min={returnRec.outDate || returnRec.fromDate || undefined} defaultValue={todayStr()} required />
            </div>
            <div>
              <label className="field-label">Actual Return Time *</label>
              <input className="input" type="time" name="inTime" defaultValue={currentTimeStr()} required />
            </div>
          </div>
          <label className="field-label" style={{ marginTop: 12 }}>Return Remarks (Optional)</label>
          <input className="input" name="remarks" placeholder="Return gate observations…" />
        </Modal>
      )}

      {/* CONFIRM FINAL PERMANENT VACATE MODAL */}
      {finalizeRec && isPermanentVacate && (
        <Modal
          title={`Confirm Final Vacate — ${finalizeRec.traineeName}`}
          onClose={() => setFinalizeRec(null)}
          submitLabel={actionBusy ? 'Finalizing…' : 'Confirm Final Vacate'}
          submitDisabled={actionBusy}
          onSubmit={async (e) => {
            const d = formData(e);
            const ok = await handleAction(`/api/${apiSlug}/${encodeURIComponent(finalizeRec.id)}/finalize`, 'PATCH', d);
            if (ok) setFinalizeRec(null);
          }}
        >
          <div className="notice" style={{ marginBottom: 14 }}>
            Finalizing marks this trainee as <strong>PERMANENT VACATE</strong> and preserves all profile, payment, room, attendance, and application history records.
          </div>
          <label className="field-label">Actual Vacate Date *</label>
          <input
            className="input"
            type="date"
            name="actualVacateDate"
            defaultValue={finalizeRec.requestedVacateDate || todayStr()}
            required
          />
          <label className="field-label" style={{ marginTop: 12 }}>Finalization Remarks (Optional)</label>
          <input className="input" name="remarks" placeholder="Clearance / key handover notes…" />
        </Modal>
      )}

      {/* UPDATE ACTUAL VACATE DATE MODAL */}
      {actualDateRec && isPermanentVacate && (
        <Modal
          title={`Update Actual Vacate Date — ${actualDateRec.id}`}
          onClose={() => setActualDateRec(null)}
          submitLabel={actionBusy ? 'Saving…' : 'Save Date'}
          submitDisabled={actionBusy}
          onSubmit={async (e) => {
            const d = formData(e);
            const ok = await handleAction(`/api/${apiSlug}/${encodeURIComponent(actualDateRec.id)}/actual-date`, 'PATCH', d);
            if (ok) setActualDateRec(null);
          }}
        >
          <label className="field-label">Actual Vacate Date *</label>
          <input
            className="input"
            type="date"
            name="actualVacateDate"
            defaultValue={actualDateRec.actualVacateDate || actualDateRec.requestedVacateDate || todayStr()}
            required
          />
        </Modal>
      )}

      {/* ADMIN CREATE MODAL */}
      {showCreate && (
        <Modal
          title={createButtonLabel || 'New Application'}
          onClose={() => setShowCreate(false)}
          submitLabel={actionBusy ? 'Saving…' : 'Create Application'}
          submitDisabled={actionBusy}
          onSubmit={async (e) => {
            const d = formData(e);
            const trainee = getTrainee(String(d.traineeId || '').trim().toUpperCase());
            if (!trainee) {
              notify('Unknown Trainee ID.');
              return;
            }
            const ok = await handleAction(`/api/${apiSlug}`, 'POST', d);
            if (ok) setShowCreate(false);
          }}
        >
          <label className="field-label">Trainee ID *</label>
          <input className="input" name="traineeId" list={`${mode}-trainees-list`} defaultValue={filterTraineeId} required />
          <datalist id={`${mode}-trainees-list`}>
            {(db.trainees || []).map((t) => (
              <option key={t.traineeId || t.qrId} value={t.traineeId || t.qrId}>
                {t.name} ({t.hostel || 'Unallocated'})
              </option>
            ))}
          </datalist>

          {isPermanentVacate ? (
            <>
              <label className="field-label" style={{ marginTop: 12 }}>Requested Permanent Vacate Date *</label>
              <input className="input" type="date" name="requestedVacateDate" defaultValue={todayStr()} required />
              <label className="field-label" style={{ marginTop: 12 }}>Reason for Permanent Vacate *</label>
              <input className="input" name="reason" required />
              <label className="field-label" style={{ marginTop: 12 }}>Forwarding Address *</label>
              <input className="input" name="forwardingAddress" required />
            </>
          ) : (
            <>
              <div className="two-col" style={{ marginTop: 12 }}>
                <div>
                  <label className="field-label">{mode === 'leave' ? 'Leave Start Date *' : 'Outing Date *'}</label>
                  <input className="input" type="date" name="outDate" defaultValue={todayStr()} required />
                </div>
                <div>
                  <label className="field-label">Departure Time *</label>
                  <input className="input" type="time" name="outTime" defaultValue={currentTimeStr()} required />
                </div>
              </div>
              <div className="two-col" style={{ marginTop: 12 }}>
                <div>
                  <label className="field-label">Expected Return Date *</label>
                  <input className="input" type="date" name="expectedReturnDate" defaultValue={todayStr()} required />
                </div>
                <div>
                  <label className="field-label">Expected Return Time</label>
                  <input className="input" type="time" name="expectedReturnTime" defaultValue="20:00" />
                </div>
              </div>
              <label className="field-label" style={{ marginTop: 12 }}>{mode === 'leave' ? 'Destination / Address *' : 'Destination *'}</label>
              <input className="input" name="destination" required />
              <label className="field-label" style={{ marginTop: 12 }}>{mode === 'leave' ? 'Reason for Leave *' : 'Purpose of Outing *'}</label>
              <input className="input" name="purpose" required />
            </>
          )}
          <label className="field-label" style={{ marginTop: 12 }}>Contact Number *</label>
          <input className="input" name="contactNumber" required />
          <label className="field-label" style={{ marginTop: 12 }}>Additional Remarks (Optional)</label>
          <input className="input" name="remarks" />
        </Modal>
      )}

      {/* SUPER ADMIN DELETE MODAL */}
      {deleteRec && (
        <Modal
          title={`Delete Record — ${deleteRec.id}`}
          onClose={() => setDeleteRec(null)}
          submitLabel={actionBusy ? 'Deleting…' : 'Yes, Delete Record'}
          submitDisabled={actionBusy}
          onSubmit={async () => {
            const ok = await handleAction(`/api/${apiSlug}/${encodeURIComponent(deleteRec.id)}`, 'DELETE', {});
            if (ok) setDeleteRec(null);
          }}
        >
          <p style={{ marginTop: 0, fontSize: 14 }}>
            Permanently delete <strong>{deleteRec.id}</strong> for <strong>{deleteRec.traineeName}</strong>? Master trainee data and other records will remain intact.
          </p>
        </Modal>
      )}
    </>
  );
}
