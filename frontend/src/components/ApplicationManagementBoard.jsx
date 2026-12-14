import { useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from '../store.jsx';
import { Badge, Card, Icon, Modal, Table, formData } from './ui.jsx';
import QrSelfServiceCard from './QrSelfServiceCard.jsx';
import { calculateDuration, currentTimeStr, fmtDate, todayStr } from '../utils/dates.js';
import { api } from '../utils/api.js';
import { getEffectiveApplicationStatus, isOverdueMovement } from '../utils/applicationStatus.js';

const PAGE_SIZE = 20;
const LEAVE_TYPES = [
  'Casual Leave',
  'Sick Leave',
  'Home / Personal Leave',
  'Emergency Leave',
  'Official / Training Leave',
  'Other',
];

function formatDateTimeCell(dateVal, timeVal) {
  if (!dateVal && !timeVal) return '—';
  const d = dateVal ? fmtDate(dateVal) : '';
  return [d, timeVal].filter(Boolean).join(' ') || '—';
}

function computeElapsedOutside(rec) {
  const outDate = rec.outDate || rec.fromDate || rec.date || '';
  const outTime = rec.outTime || '';
  if (rec.outDateTime) {
    const ms = Date.now() - new Date(rec.outDateTime).getTime();
    if (Number.isFinite(ms) && ms >= 0) {
      const mins = Math.floor(ms / 60000);
      if (mins < 60) return `${mins} min${mins === 1 ? '' : 's'}`;
      const hrs = Math.floor(mins / 60);
      const rem = mins % 60;
      if (hrs < 24) return rem > 0 ? `${hrs} hr${hrs > 1 ? 's' : ''} ${rem} min${rem > 1 ? 's' : ''}` : `${hrs} hr${hrs > 1 ? 's' : ''}`;
      const days = Math.floor(hrs / 24);
      return `${days} day${days > 1 ? 's' : ''} ${hrs % 24} hr${hrs % 24 === 1 ? '' : 's'}`;
    }
  }
  if (outDate && outTime) {
    return calculateDuration(outDate, outTime, todayStr(), currentTimeStr());
  }
  return '';
}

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
  const [traineeIdFilter, setTraineeIdFilter] = useState(filterTraineeId);
  const [traineeNameFilter, setTraineeNameFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const [viewRec, setViewRec] = useState(null);
  const [approveRec, setApproveRec] = useState(null);
  const [rejectRec, setRejectRec] = useState(null);
  const [returnRec, setReturnRec] = useState(null);
  const [finalizeRec, setFinalizeRec] = useState(null);
  const [actualDateRec, setActualDateRec] = useState(null);
  const [deleteRec, setDeleteRec] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const isPermanentVacate = mode === 'permanent-vacate';

  useEffect(() => {
    setTraineeIdFilter(filterTraineeId);
  }, [filterTraineeId]);

  const fetchApplications = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (isPermanentVacate && q.trim()) qs.set('q', q.trim());
      if (traineeIdFilter.trim()) qs.set('traineeId', traineeIdFilter.trim());
      if (!isPermanentVacate && traineeNameFilter.trim()) qs.set('traineeName', traineeNameFilter.trim());
      if (statusFilter) qs.set('status', statusFilter);
      if (fromDate) qs.set('from', fromDate);
      if (toDate) qs.set('to', toDate);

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
      const traineeMap = new Map();
      (db.trainees || []).forEach((tr) => {
        if (tr.traineeId) traineeMap.set(String(tr.traineeId).toUpperCase(), tr);
        if (tr.qrId) traineeMap.set(String(tr.qrId).toUpperCase(), tr);
      });
      const decorated = (db.outingVacate || [])
        .filter((r) => matchTypes.includes(r.type))
        .map((r) => {
          const tr =
            traineeMap.get(String(r.traineeId || '').toUpperCase()) ||
            traineeMap.get(String(r.qrId || '').toUpperCase());
          return {
            ...r,
            roomNo: r.roomNo || tr?.roomNo || '',
            hostel: r.hostel || tr?.hostel || '',
            effectiveStatus: getEffectiveApplicationStatus(r),
            isOverdue: isOverdueMovement(r),
          };
        });

      const tidLc = traineeIdFilter.trim().toLowerCase();
      const nameLc = traineeNameFilter.trim().toLowerCase();
      const qLc = q.trim().toLowerCase();
      const filtered = decorated.filter((rec) => {
        if (tidLc && !String(rec.traineeId || '').toLowerCase().includes(tidLc) && !String(rec.qrId || '').toLowerCase().includes(tidLc)) {
          return false;
        }
        if (nameLc && !String(rec.traineeName || '').toLowerCase().includes(nameLc)) return false;
        if (statusFilter && rec.effectiveStatus !== statusFilter) return false;
        if (isPermanentVacate && qLc) {
          const hay = [rec.id, rec.traineeId, rec.traineeName, rec.destination, rec.reason].map((v) => String(v || '').toLowerCase());
          if (!hay.some((v) => v.includes(qLc))) return false;
        }
        const dateVal = String(rec.requestedVacateDate || rec.outDate || rec.fromDate || rec.applicationDate || rec.date || '').slice(0, 10);
        if (fromDate && (!dateVal || dateVal < fromDate)) return false;
        if (toDate && (!dateVal || dateVal > toDate)) return false;
        return true;
      });
      setRecords(filtered);
    } finally {
      setLoading(false);
    }
  }, [apiSlug, mode, isPermanentVacate, q, traineeIdFilter, traineeNameFilter, statusFilter, fromDate, toDate, db.outingVacate, db.trainees]);

  useEffect(() => {
    fetchApplications();
  }, [fetchApplications]);

  useEffect(() => {
    setPage(1);
  }, [q, traineeIdFilter, traineeNameFilter, statusFilter, fromDate, toDate, filterTraineeId]);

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

    if (isPermanentVacate) {
      const appDate = rec.applicationDate || rec.date || '';
      const reqDate = rec.requestedVacateDate || rec.outDate || rec.fromDate || '';
      const retCell = rec.actualVacateDate ? fmtDate(rec.actualVacateDate) : '—';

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
        reqDate ? fmtDate(reqDate) : '—',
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
          {st === 'APPROVED' && (
            <button
              type="button"
              className="btn btn-primary btn-xs"
              onClick={() => setFinalizeRec(rec)}
            >
              <Icon name="check" size={13} /> Confirm Final Vacate
            </button>
          )}
          {['APPROVED', 'COMPLETED'].includes(st) && (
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
    }

    // OUTING & LEAVE MOVEMENT ROWS (No Approve / Reject buttons)
    const outDate = rec.outDate || rec.fromDate || rec.date || '';
    const outTime = rec.outTime || '';
    const inDate = rec.inDate || '';
    const inTime = rec.inTime || '';
    const roomDisplay = rec.roomNo ? (rec.hostel ? `${rec.hostel} · ${rec.roomNo}` : rec.roomNo) : '—';
    const expRet = rec.expectedReturnDate || rec.expectedReturn || '';
    const isOverdue = Boolean(rec.isOverdue || isOverdueMovement(rec));
    const totalDuration =
      st === 'IN'
        ? rec.duration || (outDate && outTime && inDate && inTime ? calculateDuration(outDate, outTime, inDate, inTime) : '—')
        : st === 'OUT'
        ? `${rec.liveDuration || computeElapsedOutside(rec) || 'Active'} (outside)`
        : '—';

    return [
      tid !== '—' ? (
        <a
          className="link"
          onClick={() => navigate(mode, { traineeId: tid })}
          title={`Filter ${pageTitle} by ${tid}`}
        >
          <strong>{tid}</strong>
        </a>
      ) : (
        '—'
      ),
      <strong>{rec.traineeName || '—'}</strong>,
      roomDisplay,
      rec.destination || '—',
      <div>
        {mode === 'leave' && rec.leaveType && (
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--purple-700, #5B21B6)', marginBottom: 2 }}>
            {rec.leaveType}
          </div>
        )}
        <div>{rec.reason || rec.purpose || '—'}</div>
      </div>,
      <div>
        <div>{formatDateTimeCell(outDate, outTime)}</div>
        {expRet && (
          <div className="muted" style={{ fontSize: 11 }}>
            Exp: {fmtDate(expRet)}{rec.expectedReturnTime ? ` ${rec.expectedReturnTime}` : ''}
          </div>
        )}
      </div>,
      inDate ? formatDateTimeCell(inDate, inTime) : <span className="muted">—</span>,
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'flex-start' }}>
        <Badge status={st} />
        {st === 'OUT' && (
          <span style={{ fontSize: 11, color: isOverdue ? '#dc2626' : '#92400e', fontWeight: 600 }}>
            {isOverdue ? 'Currently outside · Overdue' : 'Currently outside'}
          </span>
        )}
        {st === 'IN' && (
          <span style={{ fontSize: 11, color: '#15803d', fontWeight: 600 }}>
            Returned to hostel
          </span>
        )}
      </div>,
      <span style={{ fontWeight: st === 'IN' ? 600 : 500 }}>{totalDuration}</span>,
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-ghost btn-xs" onClick={() => setViewRec(rec)}>
          <Icon name="eye" size={13} /> View
        </button>
        {st === 'OUT' && (
          <button
            type="button"
            className="btn btn-primary btn-xs"
            onClick={() => setReturnRec(rec)}
          >
            <Icon name="check" size={13} /> Mark IN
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

  const hasFilters = Boolean(
    (isPermanentVacate && q) || traineeIdFilter || traineeNameFilter || statusFilter || fromDate || toDate || filterTraineeId
  );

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
      />

      {/* Search & Filters Bar */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="filter-bar">
          {isPermanentVacate ? (
            <input
              className="input"
              placeholder="Search by Application ID, Trainee ID, or Trainee Name…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          ) : (
            <>
              <input
                className="input"
                placeholder="Filter by Trainee ID…"
                value={traineeIdFilter}
                onChange={(e) => setTraineeIdFilter(e.target.value)}
              />
              <input
                className="input"
                placeholder="Filter by Trainee Name…"
                value={traineeNameFilter}
                onChange={(e) => setTraineeNameFilter(e.target.value)}
              />
            </>
          )}
          <select className="input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All Statuses</option>
            {statusOptions.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <input className="input" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} title="From date" />
          <input className="input" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} title="To date" />
          {hasFilters && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setQ('');
                setTraineeIdFilter('');
                setTraineeNameFilter('');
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

      {/* Records Table */}
      <Card noPad>
        {loading && records.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center' }} className="muted">
            Loading records…
          </div>
        ) : (
          <Table
            headers={
              isPermanentVacate
                ? [
                    'Application ID',
                    'Trainee ID',
                    'Trainee Name',
                    'Application Date',
                    'Requested Vacate Date',
                    'Actual Vacate Date',
                    'Status',
                    'Actions',
                  ]
                : [
                    'Trainee ID',
                    'Trainee Name',
                    'Room Number',
                    'Destination',
                    'Reason',
                    'OUT Date & Time',
                    'IN Date & Time',
                    'Current Status',
                    'Total Duration Outside',
                    'Actions',
                  ]
            }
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

      {/* VIEW DETAILS MODAL */}
      {viewRec && (
        <Modal title={`Movement Record — ${viewRec.id}`} onClose={() => setViewRec(null)}>
          <div className="info-grid" style={{ marginBottom: 14 }}>
            <div className="info-item"><div className="info-k">Trainee Name</div><div className="info-v">{viewRec.traineeName || '—'}</div></div>
            <div className="info-item"><div className="info-k">Trainee ID</div><div className="info-v">{viewRec.traineeId || viewRec.qrId || '—'}</div></div>
            <div className="info-item"><div className="info-k">Hostel &amp; Room</div><div className="info-v">{viewRec.hostel || '—'} {viewRec.roomNo ? `(Rm ${viewRec.roomNo})` : ''}</div></div>
            <div className="info-item">
              <div className="info-k">Current Status</div>
              <div className="info-v"><Badge status={viewRec.effectiveStatus || getEffectiveApplicationStatus(viewRec)} /></div>
            </div>
            <div className="info-item"><div className="info-k">Mobile Number</div><div className="info-v">{viewRec.mobile || viewRec.contactNumber || '—'}</div></div>
            {viewRec.department && <div className="info-item"><div className="info-k">Department</div><div className="info-v">{viewRec.department}</div></div>}

            {isPermanentVacate ? (
              <>
                <div className="info-item"><div className="info-k">Application Date</div><div className="info-v">{fmtDate(viewRec.applicationDate || viewRec.date)}</div></div>
                <div className="info-item"><div className="info-k">Requested Vacate Date</div><div className="info-v">{fmtDate(viewRec.requestedVacateDate || viewRec.outDate || viewRec.fromDate)}</div></div>
                <div className="info-item"><div className="info-k">Actual Vacate Date</div><div className="info-v">{viewRec.actualVacateDate ? fmtDate(viewRec.actualVacateDate) : 'Pending Finalization'}</div></div>
                <div className="info-item" style={{ gridColumn: '1 / -1' }}><div className="info-k">Forwarding Address</div><div className="info-v">{viewRec.forwardingAddress || viewRec.destination || '—'}</div></div>
              </>
            ) : (
              <>
                {mode === 'leave' && viewRec.leaveType && (
                  <div className="info-item"><div className="info-k">Leave Type</div><div className="info-v">{viewRec.leaveType}</div></div>
                )}
                <div className="info-item"><div className="info-k">OUT Date &amp; Time</div><div className="info-v">{formatDateTimeCell(viewRec.outDate || viewRec.fromDate, viewRec.outTime)}</div></div>
                <div className="info-item"><div className="info-k">Expected Return</div><div className="info-v">{formatDateTimeCell(viewRec.expectedReturnDate || viewRec.expectedReturn, viewRec.expectedReturnTime)}</div></div>
                <div className="info-item"><div className="info-k">{mode === 'leave' ? 'Going To / Address' : 'Destination'}</div><div className="info-v">{viewRec.destination || '—'}</div></div>
                <div className="info-item"><div className="info-k">IN Date &amp; Time</div><div className="info-v">{viewRec.inDate ? formatDateTimeCell(viewRec.inDate, viewRec.inTime) : 'Currently Outside'}</div></div>
                <div className="info-item"><div className="info-k">Total Duration Outside</div><div className="info-v">{viewRec.duration || viewRec.liveDuration || '—'}</div></div>
              </>
            )}
            <div className="info-item" style={{ gridColumn: '1 / -1' }}><div className="info-k">Reason</div><div className="info-v">{viewRec.reason || viewRec.purpose || '—'}</div></div>
            {viewRec.remarks && <div className="info-item" style={{ gridColumn: '1 / -1' }}><div className="info-k">Remarks</div><div className="info-v">{viewRec.remarks}</div></div>}
            {isPermanentVacate && viewRec.approvedBy && (
              <div className="info-item"><div className="info-k">Approved By</div><div className="info-v">{viewRec.approvedBy} {viewRec.approvedAt ? `· ${fmtDate(viewRec.approvedAt)}` : ''}</div></div>
            )}
            {isPermanentVacate && viewRec.rejectedBy && (
              <div className="info-item"><div className="info-k">Rejected By</div><div className="info-v">{viewRec.rejectedBy} · {viewRec.rejectionReason || ''}</div></div>
            )}
          </div>

          {Array.isArray(viewRec.statusHistory) && viewRec.statusHistory.length > 0 && (
            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
              <div className="field-label" style={{ marginBottom: 6 }}>Transaction History</div>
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

      {/* APPROVE / REJECT MODALS — ONLY FOR PERMANENT VACATE */}
      {isPermanentVacate && approveRec && (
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

      {isPermanentVacate && rejectRec && (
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

      {/* MARK IN (RETURNED) MODAL — OUTING & LEAVE */}
      {returnRec && !isPermanentVacate && (
        <Modal
          title={`Confirm Return (IN) — ${returnRec.traineeName}`}
          onClose={() => setReturnRec(null)}
          submitLabel={actionBusy ? 'Updating…' : 'Confirm IN'}
          submitDisabled={actionBusy}
          onSubmit={async (e) => {
            const d = formData(e);
            const ok = await handleAction(`/api/${apiSlug}/${encodeURIComponent(returnRec.id)}/return`, 'PATCH', d);
            if (ok) setReturnRec(null);
          }}
        >
          <div className="two-col">
            <div>
              <label className="field-label">IN Date *</label>
              <input className="input" type="date" name="inDate" min={returnRec.outDate || returnRec.fromDate || undefined} defaultValue={todayStr()} required />
            </div>
            <div>
              <label className="field-label">IN Time *</label>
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
          title={createButtonLabel || 'New Record'}
          onClose={() => setShowCreate(false)}
          submitLabel={actionBusy ? 'Saving…' : isPermanentVacate ? 'Create Application' : 'Record OUT'}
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
              <label className="field-label" style={{ marginTop: 12 }}>Contact Number *</label>
              <input className="input" name="contactNumber" required />
            </>
          ) : (
            <>
              {mode === 'leave' && (
                <>
                  <label className="field-label" style={{ marginTop: 12 }}>Leave Type *</label>
                  <select className="input" name="leaveType" defaultValue="Casual Leave" required>
                    {LEAVE_TYPES.map((lt) => (
                      <option key={lt} value={lt}>{lt}</option>
                    ))}
                  </select>
                </>
              )}
              <div className="two-col" style={{ marginTop: 12 }}>
                <div>
                  <label className="field-label">{mode === 'leave' ? 'Leave Start Date *' : 'Out Date *'}</label>
                  <input className="input" type="date" name="outDate" defaultValue={todayStr()} required />
                </div>
                <div>
                  <label className="field-label">Out Time *</label>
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
                  <input className="input" type="time" name="expectedReturnTime" />
                </div>
              </div>
              <label className="field-label" style={{ marginTop: 12 }}>{mode === 'leave' ? 'Going To / Address *' : 'Destination / Going To *'}</label>
              <input className="input" name="destination" required />
              <label className="field-label" style={{ marginTop: 12 }}>{mode === 'leave' ? 'Reason for Leave *' : 'Reason for Outing *'}</label>
              <input className="input" name="purpose" required />
              <label className="field-label" style={{ marginTop: 12 }}>Contact Number (Optional if on profile)</label>
              <input className="input" name="contactNumber" />
            </>
          )}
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
