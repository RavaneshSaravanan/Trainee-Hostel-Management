import { useState } from 'react';
import { useStore } from '../store.jsx';
import { Icon } from './ui.jsx';

import { CONSOLE_PAGE, PAGES } from '../data/defaults.js';
import { isComplete } from '../utils/details.js';

/** Sidebar items = built-in pages + the Super Admin's renames / hide / order (config.pages), limited by role. */
export function navItems(config, can) {
  const items = PAGES.map((p, i) => {
    const o = config.pages[p.id] || {};
    return { ...p, label: o.label || p.label, visible: o.visible !== false, order: o.order ?? i };
  }).filter((p) => p.visible && can(p.id)).sort((a, b) => a.order - b.order);
  return can('console') ? [...items, CONSOLE_PAGE] : items;
}

export default function Layout({ children }) {
  const { session, route, navigate, logout, getTrainee, db, config, can, canTraineeSub, notify, roleName, syncError, setSyncError } = useStore();
  const NAV = navItems(config, can);
  const isApprover = (config?.approvalConfig?.approvers || []).some((a) => a.userId === session?.id);
  const isApprovalEnabled = config?.approvalConfig?.enabled !== false;
  const pendingApprovalsCount =
    canTraineeSub('pending') && isApprovalEnabled && isApprover
      ? db.trainees.filter((t) => t.hostelStatus === 'PENDING REVIEW').length
      : 0;
  const pendingDetails =
    canTraineeSub('incomplete') || canTraineeSub('all')
      ? db.trainees.filter((t) => t.hostelStatus !== 'INACTIVE' && t.employmentStatus === 'ACTIVE' && !isComplete(t, config.customFields)).length
      : 0;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');

  const activeId = route.view === 'trainee-profile' || route.view === 'review' ? 'trainees' : route.view;
  const title =
    route.view === 'trainee-profile'
      ? 'Trainee Profile'
      : route.view === 'review'
      ? 'Trainee Review'
      : (NAV.find((n) => n.id === activeId) || {}).label || 'Access Restricted';

  // Primary search = Trainee ID. Exact ID (or single match) opens the profile directly.
  const search = () => {
    const query = q.trim();
    if (!query) return;
    if (!canTraineeSub('all')) {
      notify('Access denied: Your role does not have All Trainees permission.');
      return;
    }
    const exact = getTrainee(query.toUpperCase()) || getTrainee(query);
    if (exact) { navigate('trainee-profile', { id: exact.traineeId }); setQ(''); return; }
    const lc = query.toLowerCase();
    const matches = db.trainees.filter((t) =>
      [t.traineeId, t.hostelId, t.name, t.mobile, t.hostel, t.roomNo].some((v) => String(v || '').toLowerCase().includes(lc))
    );
    if (matches.length === 1) navigate('trainee-profile', { id: matches[0].traineeId });
    else navigate('trainees', { tab: 'all', q: query });
    setQ('');
  };

  const go = (id) => {
    if (window.location.hash && window.location.hash.startsWith('#/')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    navigate(id);
    setOpen(false);
  };

  return (
    <div className="shell">
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="side-brand">
          <div className="brand-mark small"><img src={config.logo || '/favicon.png'} alt="App Logo" className="brand-logo" /></div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="side-brand-title">{config.appName}</div>
            <div className="side-brand-sub">{config.appSub}</div>
          </div>
          <button className="icon-btn side-close-btn" onClick={() => setOpen(false)} aria-label="Close navigation" title="Close"><Icon name="x" size={18} /></button>
        </div>
        <nav className="side-nav">
          {NAV.map((n, idx) => {
            const prevGroup = idx > 0 ? NAV[idx - 1].group : undefined;
            const showGroupHeader = Boolean(n.group) && n.group !== prevGroup;
            return (
              <div key={n.id}>
                {showGroupHeader && <div className="side-group-label">{n.group}</div>}
                <button className={`side-link ${activeId === n.id ? 'active' : ''}`} onClick={() => go(n.id)}>
                  <Icon name={n.icon} size={18} /><span>{n.label}</span>
                  {n.id === 'trainees' && (pendingApprovalsCount > 0 || pendingDetails > 0) && (
                    <span
                      className="nav-badge"
                      style={{ background: pendingApprovalsCount > 0 ? 'var(--red, #DC2626)' : undefined }}
                      title={pendingApprovalsCount > 0 ? `${pendingApprovalsCount} pending trainee approval(s)` : `${pendingDetails} trainees with pending details`}
                    >
                      {pendingApprovalsCount > 0 ? pendingApprovalsCount : pendingDetails}
                    </span>
                  )}
                </button>
              </div>
            );
          })}
        </nav>
        <div className="side-user">
          <div className="side-user-avatar">{session.name.charAt(0).toUpperCase()}</div>
          <div className="side-user-info">
            <div className="side-user-role">{roleName.toUpperCase()}</div>
            <div className="side-user-name">{session.name}</div>
          </div>
          <button className="icon-btn" title="Log out" onClick={logout}><Icon name="logout" size={17} /></button>
        </div>
      </aside>
      {open && <div className="sidebar-scrim open" onClick={() => setOpen(false)} />}

      <div className="main">
        <header className="topbar">
          <button className="icon-btn mobile-menu-btn" onClick={() => setOpen(!open)} aria-label="Toggle navigation menu" title="Open navigation menu"><Icon name="menu" size={20} /></button>
          <div className="topbar-title">{title}</div>
          <div className="topbar-search">
            <Icon name="search" size={16} />
            <input
              className="topbar-search-input"
              placeholder="Search ID, name, room, mobile…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && search()}
            />
          </div>
          <div className="topbar-right">
            <span className="topbar-role-pill">{roleName}</span>
          </div>
        </header>
        <main className="content">
          {syncError && (
            <div className="notice" style={{ color: 'var(--red)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <span>
                {syncError.startsWith('Server unreachable')
                  ? `Not saved yet — server unreachable. Retrying… (${syncError.replace('Server unreachable: ', '')})`
                  : syncError}
              </span>
              <button
                className="icon-btn"
                type="button"
                onClick={() => setSyncError && setSyncError('')}
                title="Dismiss notice"
                style={{ color: 'var(--red)', width: 22, height: 22, flexShrink: 0 }}
                aria-label="Dismiss error notice"
              >
                <Icon name="x" size={14} />
              </button>
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
