import { useCallback, useEffect, useState } from 'react';
import { useStore } from '../store.jsx';
import { Card, Icon, Table, UnauthorizedAccess } from '../components/ui.jsx';
import { fmtDate, todayStr } from '../utils/dates.js';
import { api, BASE_URL, getToken } from '../utils/api.js';

const REPORT_SHIFT_OPTIONS = [
  { value: 'A', label: 'A' },
  { value: 'B', label: 'B' },
  { value: 'C', label: 'C' },
  { value: 'WO', label: 'Week Off' },
  { value: 'L', label: 'Leave' },
  { value: 'G', label: 'G' },
  { value: '12HRS', label: '12 Hours' },
];

const REPORT_STATUS_OPTIONS = [
  { value: 'PRESENT', label: 'Present' },
  { value: 'ABSENT', label: 'Absent' },
  { value: 'WEEK_OFF', label: 'Week Off' },
  { value: 'LEAVE', label: 'Leave' },
  { value: 'UNMARKED', label: 'Not Marked' },
];

function StatusBadge({ status }) {
  const s = String(status || '').trim();
  if (s === 'Present') {
    return <span className="badge badge-green" style={{ fontWeight: 700 }}>Present</span>;
  }
  if (s === 'Absent') {
    return <span className="badge badge-red" style={{ fontWeight: 700 }}>Absent</span>;
  }
  if (s === 'Week Off') {
    return (
      <span
        className="badge"
        style={{ background: '#DBEAFE', color: '#1D4ED8', fontWeight: 700 }}
      >
        Week Off
      </span>
    );
  }
  if (s === 'Leave') {
    return <span className="badge badge-amber" style={{ fontWeight: 700 }}>Leave</span>;
  }
  return <span className="badge badge-gray" style={{ fontWeight: 600 }}>{s || 'Not Marked'}</span>;
}

const PAGE_SIZE = 25;

export default function AttendanceReport() {
  const { db, can, canTraineeSub, navigate, notify } = useStore();
  const today = todayStr();

  const [date, setDate] = useState(today);
  const [hostel, setHostel] = useState('');
  const [shift, setShift] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [collapsedHostels, setCollapsedHostels] = useState({});
  const [hostelPages, setHostelPages] = useState({});

  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [forbidden, setForbidden] = useState(false);

  const hasAccess = can('attendance-report');
  const canViewProfile = canTraineeSub('all');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput.trim()), 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    setHostelPages({});
  }, [date, hostel, shift, statusFilter, debouncedSearch]);

  const buildQueryString = useCallback(() => {
    const params = new URLSearchParams();
    params.set('date', date || today);
    if (hostel) params.set('hostel', hostel);
    if (shift) params.set('shift', shift);
    if (statusFilter) params.set('status', statusFilter);
    if (debouncedSearch) params.set('q', debouncedSearch);
    return params.toString();
  }, [date, today, hostel, shift, statusFilter, debouncedSearch]);

  const fetchReport = useCallback(async () => {
    if (!hasAccess) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    setForbidden(false);
    try {
      const res = await api(`/api/attendance-report?${buildQueryString()}`);
      setReport(res);
    } catch (err) {
      if (err?.status === 403) {
        setForbidden(true);
      } else {
        setError(err.message || 'Failed to load attendance report.');
      }
    } finally {
      setLoading(false);
    }
  }, [hasAccess, buildQueryString]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport, db.attendance?.length, db.trainees?.length]);

  if (!hasAccess || forbidden) {
    return (
      <UnauthorizedAccess
        title="Attendance Report Access Denied"
        message="Your current role does not have permission to view the Hostel-Wise Attendance Report."
      />
    );
  }

  const handleDownloadExcel = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const token = getToken();
      const qs = buildQueryString();
      const res = await fetch(`${BASE_URL}/api/attendance-report/export?${qs}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Excel export failed (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Hostel_Attendance_Report_${date || today}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      notify(`Downloaded Hostel_Attendance_Report_${date || today}.xlsx`);
    } catch (err) {
      notify(err.message || 'Failed to download Excel attendance report.');
    } finally {
      setExporting(false);
    }
  };

  const resetFilters = () => {
    setDate(today);
    setHostel('');
    setShift('');
    setStatusFilter('');
    setSearchInput('');
    setDebouncedSearch('');
  };

  const toggleHostelSection = (hName) => {
    setCollapsedHostels((prev) => ({ ...prev, [hName]: !prev[hName] }));
  };

  const toggleAllSections = (collapse) => {
    const next = {};
    for (const g of report?.hostelGroups || []) {
      next[g.hostelName] = collapse;
    }
    setCollapsedHostels(next);
  };

  const hostelOptions =
    report?.availableHostels?.length > 0
      ? report.availableHostels
      : (db.hostels || []).map((h) => h.name).filter(Boolean);

  const summary = report?.summary || {
    totalTrainees: 0,
    presentTrainees: 0,
    absentTrainees: 0,
    weekOffTrainees: 0,
    leaveTrainees: 0,
    notMarkedTrainees: 0,
    totalHostels: 0,
    attendancePercentage: 0,
  };

  const hostelSummaries = report?.hostelSummaries || [];
  const hostelGroups = report?.hostelGroups || [];
  const filtersModified = Boolean(hostel || shift || statusFilter || searchInput.trim() || date !== today);

  return (
    <>
      {/* Page Header */}
      <div className="page-head no-print" style={{ marginBottom: 16 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 22, color: 'var(--purple-900, #2E1065)', fontWeight: 800 }}>
            Attendance Report
          </h2>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
            Hostel-wise daily attendance breakdown for {fmtDate(date || today)} · Present, Absent, Week Off, Leave &amp; Not Marked.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={handleDownloadExcel}
          disabled={exporting || loading}
          style={{ background: '#16A34A', borderColor: '#15803D', whiteSpace: 'nowrap' }}
        >
          <Icon name="download" size={16} />
          {exporting ? 'Generating Excel…' : 'Download Excel'}
        </button>
      </div>

      {/* Filters Card */}
      <div className="card no-print" style={{ marginBottom: 18 }}>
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
              <label className="field-label">Hostel Filter</label>
              <select className="input" value={hostel} onChange={(e) => setHostel(e.target.value)}>
                <option value="">All Hostels</option>
                {hostelOptions.map((hName) => (
                  <option key={hName} value={hName}>
                    {hName}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ minWidth: 155, flex: '1 1 155px' }}>
              <label className="field-label">Shift Filter</label>
              <select className="input" value={shift} onChange={(e) => setShift(e.target.value)}>
                <option value="">All Shifts</option>
                {REPORT_SHIFT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ minWidth: 165, flex: '1 1 165px' }}>
              <label className="field-label">Attendance Status</label>
              <select className="input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All Statuses</option>
                {REPORT_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ minWidth: 205, flex: '1.4 1 205px' }}>
              <label className="field-label">Search Trainee</label>
              <input
                className="input"
                type="search"
                placeholder="Search by ID No or Trainee Name…"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </div>

            {filtersModified && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={resetFilters}
                style={{ height: 39 }}
              >
                <Icon name="x" size={14} /> Reset
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="alert-banner bad" style={{ marginBottom: 16 }}>
          <Icon name="alert" size={20} />
          <div className="alert-text">{error}</div>
          <button type="button" className="btn btn-danger btn-sm" onClick={fetchReport}>
            Retry
          </button>
        </div>
      )}

      {/* 7 Overall Summary Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: 12,
          marginBottom: 18,
        }}
      >
        <div className="card kpi-card" style={{ borderLeft: '4px solid var(--purple-600, #6D28D9)' }}>
          <div className="kpi-label">Total Trainees</div>
          <div className="kpi-value" style={{ color: 'var(--purple-800, #4C1D95)' }}>
            {summary.totalTrainees}
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>{fmtDate(date || today)}</div>
        </div>

        <div className="card kpi-card" style={{ borderLeft: '4px solid #16A34A' }}>
          <div className="kpi-label" style={{ color: '#15803D' }}>Present</div>
          <div className="kpi-value" style={{ color: '#16A34A' }}>
            {summary.presentTrainees}
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>{summary.attendancePercentage}% rate</div>
        </div>

        <div className="card kpi-card" style={{ borderLeft: '4px solid #DC2626' }}>
          <div className="kpi-label" style={{ color: '#B91C1C' }}>Absent</div>
          <div className="kpi-value" style={{ color: '#DC2626' }}>
            {summary.absentTrainees}
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>Confirmed absences</div>
        </div>

        <div className="card kpi-card" style={{ borderLeft: '4px solid #2563EB' }}>
          <div className="kpi-label" style={{ color: '#1D4ED8' }}>Week Off</div>
          <div className="kpi-value" style={{ color: '#2563EB' }}>
            {summary.weekOffTrainees}
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>Scheduled off</div>
        </div>

        <div className="card kpi-card" style={{ borderLeft: '4px solid #D97706' }}>
          <div className="kpi-label" style={{ color: '#B45309' }}>Leave</div>
          <div className="kpi-value" style={{ color: '#D97706' }}>
            {summary.leaveTrainees}
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>Approved / marked</div>
        </div>

        <div className="card kpi-card" style={{ borderLeft: '4px solid #64748B' }}>
          <div className="kpi-label" style={{ color: '#475569' }}>Not Marked</div>
          <div className="kpi-value" style={{ color: '#475569' }}>
            {summary.notMarkedTrainees}
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>Pending scan</div>
        </div>

        <div className="card kpi-card" style={{ borderLeft: '4px solid #7C3AED' }}>
          <div className="kpi-label" style={{ color: '#5B21B6' }}>Total Hostels</div>
          <div className="kpi-value" style={{ color: '#7C3AED' }}>
            {summary.totalHostels}
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
            {hostel ? hostel : 'All hostels'}
          </div>
        </div>
      </div>

      {/* Loading Indicator */}
      {loading && (
        <div className="card" style={{ marginBottom: 18 }}>
          <div className="empty-state">Loading hostel-wise daily attendance report…</div>
        </div>
      )}

      {/* Missing Date Attendance Notice */}
      {!loading && report && !report.hasAttendanceForDate && !shift && !statusFilter && !debouncedSearch && (
        <div
          className="alert-banner"
          style={{
            marginBottom: 18,
            background: '#FFFBEB',
            border: '1.5px solid #F59E0B',
            color: '#92400E',
          }}
        >
          <Icon name="alert" size={20} />
          <div className="alert-text">
            <strong>No attendance records found for {fmtDate(report.date)}.</strong>{' '}
            Unscanned trainees remain marked as <strong>Not Marked</strong> and are not falsely counted as Absent.
          </div>
        </div>
      )}

      {/* Hostel-Wise Summary Table */}
      {!loading && hostelSummaries.length > 0 && (
        <div style={{ marginBottom: 20 }}>
          <Card
            title="Hostel-Wise Attendance Summary"
            sub={`Date: ${fmtDate(report?.date || date)} · Attendance % excludes Week Off & Leave from eligible denominator`}
            action={
              hostelGroups.length > 1 && (
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn btn-ghost btn-xs" onClick={() => toggleAllSections(false)}>
                    Expand All
                  </button>
                  <button type="button" className="btn btn-ghost btn-xs" onClick={() => toggleAllSections(true)}>
                    Collapse All
                  </button>
                </div>
              )
            }
            noPad
          >
            <Table
              headers={[
                'Hostel Name',
                'Total Eligible Trainees',
                'Present Count',
                'Absent Count',
                'Week Off Count',
                'Leave Count',
                'Not Marked Count',
                'Attendance Percentage',
              ]}
              empty="No hostel summary available."
              rows={hostelSummaries.map((hs) => [
                <strong>{hs.hostelName}</strong>,
                hs.totalEligibleTrainees,
                <span style={{ color: '#16A34A', fontWeight: 700 }}>{hs.presentCount}</span>,
                <span style={{ color: hs.absentCount > 0 ? '#DC2626' : 'var(--gray-600)', fontWeight: 700 }}>
                  {hs.absentCount}
                </span>,
                <span style={{ color: '#2563EB', fontWeight: 600 }}>{hs.weekOffCount}</span>,
                <span style={{ color: '#D97706', fontWeight: 600 }}>{hs.leaveCount}</span>,
                <span className="muted">{hs.notMarkedCount}</span>,
                <span
                  className="chip"
                  style={{
                    background:
                      hs.attendancePercentage >= 80
                        ? '#DCFCE7'
                        : hs.attendancePercentage >= 50
                        ? '#FEF3C7'
                        : '#FEE2E2',
                    color:
                      hs.attendancePercentage >= 80
                        ? '#15803D'
                        : hs.attendancePercentage >= 50
                        ? '#92400E'
                        : '#B91C1C',
                    fontWeight: 800,
                  }}
                >
                  {hs.attendancePercentage}%
                </span>,
              ])}
            />
          </Card>
        </div>
      )}

      {/* Detailed Hostel-Wise Sections (Expandable / Collapsible) */}
      {!loading && hostelGroups.length === 0 ? (
        <Card title="Detailed Hostel Attendance">
          <div className="empty-state">
            No attendance records found matching the selected date and filters.
          </div>
        </Card>
      ) : (
        !loading &&
        hostelGroups.map((group) => {
          const isCollapsed = Boolean(collapsedHostels[group.hostelName]);
          const pageIdx = hostelPages[group.hostelName] || 1;
          const totalRecords = group.records.length;
          const totalPages = Math.max(1, Math.ceil(totalRecords / PAGE_SIZE));
          const safePage = Math.min(pageIdx, totalPages);
          const visibleRecords =
            totalRecords > PAGE_SIZE
              ? group.records.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
              : group.records;

          return (
            <div key={group.hostelName} style={{ marginBottom: 16 }}>
              <Card
                title={
                  <button
                    type="button"
                    onClick={() => toggleHostelSection(group.hostelName)}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      padding: 0,
                      font: 'inherit',
                      color: 'inherit',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                      cursor: 'pointer',
                    }}
                  >
                    <Icon name={isCollapsed ? 'down' : 'up'} size={15} />
                    <span>{group.hostelName}</span>
                  </button>
                }
                sub={`${totalRecords} Record${totalRecords === 1 ? '' : 's'} · Present: ${group.summary.presentCount} · Absent: ${group.summary.absentCount} · Week Off: ${group.summary.weekOffCount} · Leave: ${group.summary.leaveCount} · Not Marked: ${group.summary.notMarkedCount} · ${group.summary.attendancePercentage}%`}
                action={
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span
                      className="chip"
                      style={{
                        background: group.summary.attendancePercentage >= 80 ? '#DCFCE7' : '#EDE9FE',
                        color: group.summary.attendancePercentage >= 80 ? '#15803D' : '#5B21B6',
                        fontWeight: 700,
                      }}
                    >
                      {group.summary.presentCount}/{totalRecords} Present
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() => toggleHostelSection(group.hostelName)}
                    >
                      {isCollapsed ? 'Expand' : 'Collapse'}
                    </button>
                  </div>
                }
                noPad
              >
                {!isCollapsed && (
                  <>
                    <Table
                      headers={[
                        'ID No',
                        'Trainee Name',
                        'Hostel Name',
                        'Room No',
                        'Shift',
                        'Attendance Status',
                        'Attendance Date',
                        'Submission Time',
                      ]}
                      empty={`No trainees matched in ${group.hostelName} for the selected filters.`}
                      rows={visibleRecords.map((rec) => [
                        canViewProfile && rec.traineeId ? (
                          <a className="link" onClick={() => navigate('trainee-profile', { id: rec.traineeId })}>
                            {rec.idNo}
                          </a>
                        ) : (
                          <strong>{rec.idNo}</strong>
                        ),
                        rec.traineeName,
                        rec.hostelName,
                        rec.roomNo,
                        rec.shift,
                        <StatusBadge status={rec.attendanceStatus} />,
                        fmtDate(rec.attendanceDate),
                        <span className="muted" style={{ whiteSpace: 'nowrap' }}>{rec.submissionTime || '—'}</span>,
                      ])}
                    />
                    {totalPages > 1 && (
                      <div
                        className="table-foot"
                        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}
                      >
                        <span>
                          Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, totalRecords)} of {totalRecords} trainees
                        </span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs"
                            disabled={safePage <= 1}
                            onClick={() => setHostelPages((p) => ({ ...p, [group.hostelName]: safePage - 1 }))}
                          >
                            Prev
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs"
                            disabled={safePage >= totalPages}
                            onClick={() => setHostelPages((p) => ({ ...p, [group.hostelName]: safePage + 1 }))}
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </Card>
            </div>
          );
        })
      )}
    </>
  );
}
