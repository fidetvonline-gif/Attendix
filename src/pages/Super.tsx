import { Fragment, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity, Building2, ExternalLink, Fingerprint, LayoutDashboard, LogOut,
  ChevronLeft, ChevronRight, Menu, Pencil, ScrollText, Settings as SettingsIcon, ShieldCheck, Trash2, Users, X,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Card, Empty, ErrorBox, Field, Loading, Stat, btnDanger, btnPrimary, btnSecondary, inputCls, useAsync } from '@/components/common';
import { Avatar, OrgLogo, ProfilePictureUpload } from '@/components/profile-picture';
import { OurAppsSidebarLink, OurAppsSwitcher } from '@/components/our-apps';

const SUPER_NAV = [
  { to: '/super', label: 'Platform overview', group: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/super/organisations', label: 'Organisations', group: 'Overview', icon: Building2 },
  { to: '/super/users', label: 'Users', group: 'Overview', icon: Users },
  { to: '/super/audit', label: 'Platform audit log', group: 'Platform', icon: ScrollText },
  { to: '/super/health', label: 'Platform health', group: 'Platform', icon: Activity },
  { to: '/super/settings', label: 'Super Admin settings', group: 'Platform', icon: SettingsIcon },
];

export function SuperShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate(); const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('attendix-super-sidebar-collapsed') === '1'; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem('attendix-super-sidebar-collapsed', collapsed ? '1' : '0'); } catch { /* private mode */ }
  }, [collapsed]);
  useEffect(() => { setDrawerOpen(false); }, [location.pathname]);
  const doLogout = async () => { await logout(); navigate('/'); };
  const sidebarBody = (compact: boolean) => (
    <>
      <div className={`border-b border-line ${compact ? 'px-2 py-3' : 'px-4 py-3'}`}>
        <Link to="/super" className={`flex items-center gap-2.5 ${compact ? 'justify-center' : ''}`} aria-label="Attendix Super Admin">
          <span className="shrink-0 rounded-md bg-brand p-1.5 text-brand-text"><Fingerprint className="h-5 w-5" /></span>
          {!compact && (
            <span className="min-w-0 leading-none">
              <span className="block text-lg font-black italic tracking-tight">ATTENDIX</span>
              <span className="text-[9px] font-black uppercase tracking-[0.2em] text-ink-secondary">Super Admin</span>
            </span>
          )}
        </Link>
        {!compact && (
          <div className="mt-2.5 rounded-md border border-line bg-canvas px-2.5 py-1.5">
            <p className="flex items-center gap-1.5 text-[13px] font-bold leading-tight text-ink"><ShieldCheck className="h-4 w-4 text-brand" /> Platform oversight</p>
            <p className="text-xs font-semibold text-ink-secondary">Every organisation on Attendix</p>
          </div>
        )}
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5" aria-label="Super Admin menu">
        {[...new Set(SUPER_NAV.map((i) => i.group))].map((group, groupIndex) => (
          <div key={group} className="mb-1 last:mb-0">
            {!compact && <p className={`px-2.5 pb-1 text-[10px] font-black uppercase tracking-widest text-ink-secondary ${groupIndex === 0 ? 'pt-0' : 'pt-2.5'}`}>{group}</p>}
            {compact && groupIndex > 0 && <div className="mx-2 my-1.5 border-t border-line" aria-hidden="true" />}
            <ul className="space-y-0.5">
              {SUPER_NAV.filter((i) => i.group === group).map((item) => (
                <li key={item.to}>
                  <NavLink to={item.to} end={item.end} title={compact ? item.label : undefined}
                    className={({ isActive }) => `flex min-h-11 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] font-semibold lg:min-h-[34px] lg:py-1 ${compact ? 'justify-center px-0' : ''} ${isActive ? 'bg-brand-soft font-bold text-brand shadow-[inset_3px_0_0_var(--brand-primary)]' : 'text-ink-secondary hover:bg-canvas hover:text-ink'}`}>
                    <item.icon className="h-[18px] w-[18px] shrink-0" />
                    {!compact && <span className="truncate">{item.label}</span>}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="border-t border-line p-2.5">
        {user && (compact ? (
          <div className="mb-2 flex justify-center" title={user.name}><Avatar name={user.name} src={user.avatar} size={32} /></div>
        ) : (
          <div className="mb-2 flex min-w-0 items-center gap-2 px-0.5">
            <Avatar name={user.name} src={user.avatar} size={32} />
            <div className="min-w-0">
              <p className="truncate text-sm font-bold leading-tight text-ink">{user.name}</p>
              <p className="truncate text-xs text-ink-secondary">Super Admin{user.email ? ` · ${user.email}` : ''}</p>
            </div>
          </div>
        ))}
        <div className={compact ? 'space-y-1' : 'grid grid-cols-2 gap-2'}>
          <Link to="/" title="View public site" className="flex min-h-11 items-center justify-center gap-1.5 rounded-md border border-line px-2 py-1.5 text-xs font-semibold text-ink-secondary hover:bg-canvas hover:text-ink lg:min-h-[34px]">
            <ExternalLink className="h-4 w-4 shrink-0" />{!compact && 'Public site'}
          </Link>
          <button type="button" onClick={() => void doLogout()} title="Logout"
            className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-md border border-line bg-surface px-2 py-1.5 text-xs font-bold text-ink hover:bg-brand-soft lg:min-h-[34px]">
            <LogOut className="h-4 w-4 shrink-0" />{!compact && 'Logout'}
          </button>
        </div>
        <OurAppsSidebarLink compact={compact} />
      </div>
    </>
  );
  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink">
      <aside className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-line bg-surface transition-[width] lg:flex ${collapsed ? 'w-16' : 'w-60'}`} aria-label="Super Admin sidebar">
        {sidebarBody(collapsed)}
        <button type="button" onClick={() => setCollapsed((v) => !v)}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed}
          className="flex min-h-[34px] items-center justify-center gap-1.5 border-t border-line px-2 py-1.5 text-xs font-bold text-ink-secondary hover:bg-canvas hover:text-ink">
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <><ChevronLeft className="h-4 w-4" /> Collapse</>}
        </button>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b border-line bg-surface px-4 lg:hidden">
          <button type="button" className="rounded-md border border-line bg-surface p-2" aria-label="Open Super Admin menu"
            aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)}>
            <Menu className="h-5 w-5" />
          </button>
          <span className="rounded-md bg-brand p-1.5 text-brand-text"><Fingerprint className="h-5 w-5" /></span>
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-sm font-black">Attendix Super Admin</span>
            <span className="block text-xs font-semibold text-ink-secondary">Platform oversight</span>
          </span>
        </div>
        {drawerOpen && (
          <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Super Admin menu">
            <button type="button" aria-label="Close Super Admin menu" className="absolute inset-0 h-full w-full bg-ink/40"
              onClick={() => setDrawerOpen(false)} />
            <aside className="relative flex h-full w-64 max-w-[85vw] flex-col border-r border-line bg-surface">
              <button type="button" aria-label="Close menu" onClick={() => setDrawerOpen(false)}
                className="absolute right-3 top-3 rounded-md border border-line bg-surface p-1.5 text-ink-secondary">
                <X className="h-4 w-4" />
              </button>
              {sidebarBody(false)}
            </aside>
          </div>
        )}
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 pb-10 sm:px-5 lg:px-6 lg:py-6">{children}</main>
        <footer className="border-t border-line bg-surface py-6">
          <div className="mx-auto max-w-7xl px-4 text-sm text-ink-secondary sm:px-6 lg:px-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p><strong className="text-ink">Attendix</strong> · Super Admin platform oversight</p>
              <p>© {new Date().getFullYear()} FideTV Media Studio · Engineered in Nigeria</p>
            </div>
            <OurAppsSwitcher className="mt-3 border-t border-line pt-3" />
          </div>
        </footer>
      </div>
    </div>
  );
}

function PageHead({ title, sub }: { title: string; sub: string }) {
  return <div className="mb-6"><h1 className="text-3xl font-black tracking-tight">{title}</h1>
    <p className="mt-1 text-ink-secondary">{sub}</p></div>;
}

export function SuperOverview() {
  const { data, error, loading } = useAsync(() => api.superOverview());
  if (loading) return <Loading text="Loading platform overview…" />;
  if (error) return <ErrorBox error={error} />;
  const o = data!.overview;
  return (
    <div>
      <PageHead title="Platform overview" sub="Every organisation, user and attendance record on Attendix." />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Organisations" value={o.organisations.total}
          hint={`${o.organisations.institution} institutions · ${o.organisations.company} companies`} />
        <Stat label="Verified / pending" value={`${o.organisations.verified} / ${o.organisations.pendingVerification}`}
          hint={`${o.organisations.suspended} suspended`} />
        <Stat label="Staff accounts" value={o.users} hint="Admins, lecturers and managers" />
        <Stat label="Members" value={o.members} hint={`${o.students} students · ${o.employees} employees`} />
        <Stat label="Courses" value={o.courses} />
        <Stat label="Sessions" value={o.sessions} hint={`${o.activeSessions} active now`} />
        <Stat label="Attendance today" value={o.attendance.today} hint={`${o.attendance.total} records in total`} />
        <Stat label="Flagged / blocked / manual"
          value={`${o.attendance.flagged} / ${o.attendance.blocked} / ${o.attendance.manual}`}
          hint="Across the whole platform" />
      </div>
      <Card title="Email delivery" subtitle="Verification codes and links for institution sign-up.">
        <p className="text-sm text-ink-secondary">
          {o.emailProvider
            ? <>Provider configured: <strong className="text-ink">{o.emailProvider}</strong>.</>
            : 'No email provider configured yet — verification emails cannot deliver until Resend (free) or Cloudflare Email Service is set up.'}
        </p>
      </Card>
    </div>
  );
}

function orgStatus(o: any): { label: string; cls: string } {
  if (o.suspended) return { label: 'Suspended', cls: 'bg-absent-bg text-absent-text' };
  if (o.email_verified === 0) return { label: 'Pending verification', cls: 'bg-late-bg text-late-text' };
  return { label: 'Verified', cls: 'bg-present-bg text-present-text' };
}

export function SuperOrganisations() {
  const { manageOrganisation } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState(''); const [type, setType] = useState(''); const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<any>(null);
  const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const manage = async (id: string, name: string) => {
    setBusy(true);
    try {
      await manageOrganisation(id);
      toast.success(`Managing ${name} with full Super Admin access.`);
      navigate('/app');
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not enter organisation'); }
    finally { setBusy(false); }
  };
  const { data, error, loading, reload } = useAsync(
    () => api.superOrganisations({ q: q || undefined, type: type || undefined, status: status || undefined }),
    [q, type, status]);
  const openDetail = async (id: string) => {
    try { setSelected(await api.superOrganisation(id)); setReason(''); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Could not load organisation'); }
  };
  const act = async (action: 'suspend' | 'activate' | 'verify' | 'unverify' | 'resend-verification') => {
    if (!selected) return;
    setBusy(true);
    try {
      const r = await api.superOrganisationAction(selected.organisation.id, action, reason || undefined);
      toast.success(action === 'resend-verification'
        ? `Verification email ${r.delivery === 'sent' ? 'sent' : `not delivered (${r.delivery})`} to ${r.email}`
        : 'Done. Action recorded in the audit log.');
      await openDetail(selected.organisation.id);
      reload();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Action failed'); }
    finally { setBusy(false); }
  };
  const org = selected?.organisation;
  return (
    <div>
      <PageHead title="Organisations" sub="Institutions and companies on Attendix. Manage opens the full organisation dashboard with Super Admin edit access. Every action is audit-logged." />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <input className={inputCls} placeholder="Search name, profile code, email…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className={inputCls} value={type} onChange={(e) => setType(e.target.value)} aria-label="Organisation type">
          <option value="">All types</option><option value="institution">Institutions</option><option value="company">Companies</option>
        </select>
        <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Organisation status">
          <option value="">All statuses</option><option value="verified">Verified</option>
          <option value="pending">Pending verification</option><option value="suspended">Suspended</option>
          <option value="active">Active</option>
        </select>
      </div>
      <ErrorBox error={error} />
      {loading ? <Loading /> : !data?.organisations.length ? <Empty text="No organisations match." /> : (
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead><tr className="border-b border-line text-xs uppercase tracking-wide text-ink-secondary">
              <th className="px-4 py-3">Organisation</th><th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Profile code</th><th className="px-4 py-3">Members</th>
              <th className="px-4 py-3">Status</th><th className="px-4 py-3">Created</th><th className="px-4 py-3" />
            </tr></thead>
            <tbody>
              {data.organisations.map((o: any) => {
                const st = orgStatus(o);
                return (
                  <tr key={o.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-3"><p className="flex items-center gap-2.5 font-bold text-ink"><OrgLogo name={o.name} src={o.logo} size={36} />{o.name}</p>
                      <p className="text-xs text-ink-secondary">{o.institution_email || o.invite_code}</p></td>
                    <td className="px-4 py-3 capitalize">{o.type}</td>
                    <td className="px-4 py-3">{o.profile_code ? `${o.profile_regulator} ${o.profile_code}` : '—'}</td>
                    <td className="px-4 py-3">{o.members_count}</td>
                    <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-black ${st.cls}`}>{st.label}</span></td>
                    <td className="px-4 py-3 text-ink-secondary">{String(o.created_at).slice(0, 10)}</td>
                    <td className="px-4 py-3 text-right">
                      <span className="flex justify-end gap-1.5">
                        <button className={btnSecondary} onClick={() => void openDetail(o.id)}>View</button>
                        <button className={btnPrimary} disabled={busy} onClick={() => void manage(o.id, o.name)}>Manage organisation</button>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {org && (
        <div className="mt-6">
          <Card title={org.name} subtitle={`${org.type === 'institution' ? 'Institution' : 'Company'} · ${orgStatus(org).label}${org.profile_code ? ` · ${org.profile_regulator} ${org.profile_code}` : ''}`}
            action={<button className={btnSecondary} onClick={() => setSelected(null)}>Close</button>}>
            <div className="grid gap-4 sm:grid-cols-3 xl:grid-cols-6">
              <Stat label="Members" value={selected.counts.members} />
              <Stat label="Courses" value={selected.counts.courses} />
              <Stat label="Teams" value={selected.counts.teams} />
              <Stat label="Sessions" value={selected.counts.sessions} />
              <Stat label="Attendance" value={selected.counts.attendance} />
              <Stat label="Flagged" value={selected.counts.flagged} />
            </div>
            <h3 className="mt-6 text-sm font-black uppercase tracking-wide text-ink-secondary">Staff accounts</h3>
            <ul className="mt-2 divide-y divide-line text-sm">
              {selected.users.map((u: any) => (
                <li key={u.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="font-semibold text-ink">{u.name}</span>
                  <span className="text-ink-secondary">{u.email} · <span className="capitalize">{u.role}</span></span>
                </li>
              ))}
            </ul>
            {org.suspended ? (
              <p className="mt-4 rounded-md border border-absent bg-absent-bg px-4 py-3 text-sm font-semibold text-absent-text">
                Suspended{org.suspended_at ? ` on ${String(org.suspended_at).slice(0, 10)}` : ''}
                {org.suspension_reason ? ` — ${org.suspension_reason}` : ''}. Its users cannot sign in.
              </p>
            ) : null}
            <div className="mt-6 space-y-3">
              <Field label="Reason (required to suspend or manually verify)">
                <input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Verified institution email by phone with the registrar" />
              </Field>
              <div className="flex flex-wrap gap-2">
                <button className={btnPrimary} disabled={busy} onClick={() => void manage(org.id, org.name)}>
                  Manage organisation (full dashboard)
                </button>
                {org.suspended
                  ? <button className={btnPrimary} disabled={busy} onClick={() => void act('activate')}>Activate organisation</button>
                  : <button className="inline-flex items-center justify-center gap-2 rounded-md border border-absent bg-absent-bg px-5 py-3 text-sm font-bold text-absent-text disabled:opacity-50"
                      disabled={busy} onClick={() => void act('suspend')}>Suspend organisation</button>}
                {org.email_verified === 0 ? (
                  <>
                    <button className={btnPrimary} disabled={busy} onClick={() => void act('verify')}>Manually verify</button>
                    <button className={btnSecondary} disabled={busy} onClick={() => void act('resend-verification')}>Resend verification email</button>
                  </>
                ) : (
                  <button className={btnSecondary} disabled={busy} onClick={() => void act('unverify')}>Remove verification</button>
                )}
              </div>
              <div className="rounded-md border border-absent bg-absent-bg p-4">
                <p className="text-sm font-black text-absent-text">Delete organisation permanently</p>
                <p className="mt-1 text-sm text-absent-text">
                  Deletes {org.name} with all its users, members, courses, sessions and attendance.
                  This cannot be undone. The deletion itself stays in the platform audit log.
                  Type the organisation name exactly to confirm.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <input className={`${inputCls} max-w-sm`} value={deleteConfirm}
                    onChange={(e) => setDeleteConfirm(e.target.value)} placeholder={org.name}
                    aria-label="Type organisation name to confirm deletion" />
                  <button className={btnDanger} disabled={busy || deleteConfirm.trim() !== org.name}
                    onClick={async () => {
                      if (!confirm(`Permanently delete ${org.name} and all its data?`)) return;
                      setBusy(true);
                      try {
                        await api.superDeleteOrganisation(org.id, deleteConfirm.trim());
                        toast.success(`${org.name} deleted.`);
                        setSelected(null); setDeleteConfirm(''); reload();
                      } catch (e) { toast.error(e instanceof Error ? e.message : 'Delete failed'); }
                      finally { setBusy(false); }
                    }}>
                    <Trash2 className="h-4 w-4" /> Delete organisation
                  </button>
                </div>
              </div>
            </div>
            <h3 className="mt-6 text-sm font-black uppercase tracking-wide text-ink-secondary">Recent activity</h3>
            <ul className="mt-2 divide-y divide-line text-sm">
              {selected.recentAudit.map((a: any) => (
                <li key={a.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="font-semibold text-ink">{a.action}</span>
                  <span className="text-ink-secondary">{a.actor_name ?? 'System / member'} · {String(a.created_at).slice(0, 16)}</span>
                </li>
              ))}
              {!selected.recentAudit.length && <li className="py-2 text-ink-secondary">No activity recorded yet.</li>}
            </ul>
          </Card>
        </div>
      )}
    </div>
  );
}

export function SuperUsers() {
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<any>(null);
  const [resetResult, setResetResult] = useState<any>(null);
  const { data, error, loading, reload } = useAsync(() => api.superUsers(q || undefined), [q]);
  return (
    <div>
      <PageHead title="Users" sub="Staff accounts across every organisation. Edit, reset password or delete — every action is audit-logged." />
      <input className={`${inputCls} mb-4 max-w-md`} placeholder="Search name, email, role, organisation…"
        value={q} onChange={(e) => setQ(e.target.value)} />
      <ErrorBox error={error} />
      {resetResult && (
        <div className="mb-4 rounded-md border border-brand bg-brand-soft px-4 py-3 text-sm" role="status">
          <p className="font-bold text-ink">Temporary password for {resetResult.user.name} ({resetResult.user.email})</p>
          <p className="mt-1 flex flex-wrap items-center gap-2">
            <code className="rounded bg-surface px-2 py-1 font-mono font-bold text-ink">{resetResult.temporaryPassword}</code>
            <button type="button" className={btnSecondary}
              onClick={() => { void navigator.clipboard?.writeText(resetResult.temporaryPassword); toast.success('Temporary password copied'); }}>Copy</button>
            <button type="button" className={btnSecondary} onClick={() => setResetResult(null)}>Hide</button>
          </p>
          <p className="mt-1 text-ink-secondary">
            Shown once — share it securely. {resetResult.mustChangePassword
              ? 'They must choose a new password at next sign-in.'
              : 'Ask them to change it in Settings after signing in.'}
            {resetResult.delivery === 'sent' ? ' Also emailed to them.'
              : resetResult.delivery !== 'not_requested' ? ` Email not delivered (${resetResult.delivery}).` : ''}
          </p>
        </div>
      )}
      {loading ? <Loading /> : !data?.users.length ? <Empty text="No users match." /> : (
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead><tr className="border-b border-line text-xs uppercase tracking-wide text-ink-secondary">
              <th className="px-4 py-3">Name</th><th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Role</th><th className="px-4 py-3">Organisation</th>
              <th className="px-4 py-3">Created</th><th className="px-4 py-3" />
            </tr></thead>
            <tbody>
              {data.users.map((u: any) => (
                <Fragment key={u.id}>
                  <tr className="border-b border-line last:border-0">
                    <td className="px-4 py-3 font-bold text-ink"><span className="flex items-center gap-2.5"><Avatar name={u.name} src={u.avatar} size={36} />{u.name}</span></td>
                    <td className="px-4 py-3">{u.email}</td>
                    <td className="px-4 py-3 capitalize">{u.role}</td>
                    <td className="px-4 py-3">{u.organisation_name} <span className="text-ink-secondary">({u.organisation_type})</span></td>
                    <td className="px-4 py-3 text-ink-secondary">{String(u.created_at).slice(0, 10)}</td>
                    <td className="px-4 py-3">
                      <span className="flex justify-end gap-1.5">
                        <button className={btnSecondary} onClick={() => setEditing(editing?.id === u.id ? null : { ...u })}>
                          <Pencil className="h-4 w-4" /> Edit</button>
                        <button className={btnSecondary} onClick={async () => {
                          if (!confirm(`Reset password for ${u.name} (${u.organisation_name})? Their current password stops working immediately.`)) return;
                          const sendEmail = confirm('Email the temporary password to them as well? OK = email it, Cancel = show it here only.');
                          try { setResetResult(await api.superResetUserPassword(u.id, sendEmail)); toast.success('Password reset'); }
                          catch (e) { toast.error(e instanceof Error ? e.message : 'Reset failed'); }
                        }}>Reset password</button>
                        <button className={btnDanger} onClick={async () => {
                          if (!confirm(`Delete staff account ${u.name} (${u.email}) from ${u.organisation_name}?`)) return;
                          try { await api.superDeleteUser(u.id); toast.success('Staff account deleted'); reload(); }
                          catch (e) { toast.error(e instanceof Error ? e.message : 'Delete failed'); }
                        }}><Trash2 className="h-4 w-4" /></button>
                      </span>
                    </td>
                  </tr>
                  {editing?.id === u.id && (
                    <tr key={`${u.id}-edit`} className="border-b border-line bg-canvas">
                      <td colSpan={6} className="px-4 py-3">
                        <form className="grid gap-3 sm:grid-cols-3" onSubmit={async (e) => {
                          e.preventDefault();
                          try {
                            await api.superUpdateUser(u.id, { name: editing.name, email: editing.email, role: editing.role });
                            setEditing(null); reload(); toast.success('Staff account updated');
                          } catch (err) { toast.error(err instanceof Error ? err.message : 'Update failed'); }
                        }}>
                          <Field label="Full name"><input required className={inputCls} value={editing.name}
                            onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
                          <Field label="Email"><input required type="email" className={inputCls} value={editing.email}
                            onChange={(e) => setEditing({ ...editing, email: e.target.value })} /></Field>
                          <Field label="Role"><select className={inputCls} value={editing.role}
                            onChange={(e) => setEditing({ ...editing, role: e.target.value })}>
                            <option value="admin">Admin</option><option value="lecturer">Lecturer</option><option value="manager">Manager</option>
                          </select></Field>
                          <div className="sm:col-span-3">
                            <ProfilePictureUpload name={u.name} src={u.avatar} label="Staff profile picture"
                              onSave={async (image) => { await api.setProfilePicture('user', image, u.id); reload(); }} />
                          </div>
                          <div className="flex gap-2 sm:col-span-3">
                            <button className={btnPrimary}>Save staff account</button>
                            <button type="button" className={btnSecondary} onClick={() => setEditing(null)}>Cancel</button>
                          </div>
                        </form>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function SuperAudit() {
  const [q, setQ] = useState('');
  const { data, error, loading } = useAsync(() => api.superAudit({ q: q || undefined, limit: '200' }), [q]);
  return (
    <div>
      <PageHead title="Platform audit log" sub="Every recorded action across all organisations, including Super Admin actions." />
      <input className={`${inputCls} mb-4 max-w-md`} placeholder="Search action, organisation, actor…"
        value={q} onChange={(e) => setQ(e.target.value)} />
      <ErrorBox error={error} />
      {loading ? <Loading /> : !data?.audit.length ? <Empty text="No audit entries match." /> : (
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead><tr className="border-b border-line text-xs uppercase tracking-wide text-ink-secondary">
              <th className="px-4 py-3">Action</th><th className="px-4 py-3">Organisation</th>
              <th className="px-4 py-3">Actor</th><th className="px-4 py-3">Details</th>
              <th className="px-4 py-3">When</th>
            </tr></thead>
            <tbody>
              {data.audit.map((a: any) => (
                <tr key={a.id} className="border-b border-line align-top last:border-0">
                  <td className="px-4 py-3 font-bold text-ink">{a.action}</td>
                  <td className="px-4 py-3">{a.organisation_name ?? 'Platform'}</td>
                  <td className="px-4 py-3">{a.actor_name}{a.actor_role ? <span className="text-ink-secondary"> · {a.actor_role.replace(/_/g, ' ')}</span> : null}</td>
                  <td className="max-w-xs break-words px-4 py-3 text-xs text-ink-secondary">{a.details}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-ink-secondary">{String(a.created_at).slice(0, 16)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function SuperHealth() {
  const { data, error, loading } = useAsync(() => api.superHealth());
  if (loading) return <Loading text="Checking platform health…" />;
  if (error) return <ErrorBox error={error} />;
  const h = data!.health;
  return (
    <div>
      <PageHead title="Platform health" sub="Email delivery, integrations and database counts." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Integrations">
          <ul className="divide-y divide-line text-sm">
            <li className="flex justify-between py-2.5"><span className="font-semibold">Email provider</span>
              <span className={h.emailProvider ? 'font-bold text-present-text' : 'font-bold text-absent-text'}>
                {h.emailProvider ?? 'Not configured'}</span></li>
            <li className="flex justify-between py-2.5"><span className="font-semibold">EMAIL_FROM set</span>
              <span>{h.emailFromConfigured ? 'Yes' : 'No'}</span></li>
            <li className="flex justify-between py-2.5"><span className="font-semibold">Gemini narrative (optional)</span>
              <span>{h.geminiConfigured ? 'Configured' : 'Not configured — deterministic insights only'}</span></li>
            <li className="flex justify-between py-2.5"><span className="font-semibold">Super Admin accounts</span>
              <span>{h.superAdmins}</span></li>
          </ul>
          {!h.emailProvider && (
            <p className="mt-3 text-sm text-ink-secondary">
              Verification emails cannot deliver until a provider is configured. Free route: Resend free tier
              with a verified sending domain, then set <code>RESEND_API_KEY</code> and <code>EMAIL_FROM</code> in
              Cloudflare Pages secrets/variables.
            </p>
          )}
        </Card>
        <Card title="Database counts">
          <ul className="divide-y divide-line text-sm">
            {Object.entries(h.counts).map(([table, n]) => (
              <li key={table} className="flex justify-between py-2.5">
                <span className="font-semibold">{table}</span><span>{n as number}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

export function SuperSettings() {
  const { user, refresh } = useAuth();
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const changePw = async (e: FormEvent) => {
    e.preventDefault();
    if (pw.next !== pw.confirm) { toast.error('New password and confirmation do not match'); return; }
    setBusy(true);
    try {
      await api.changePassword(pw.current, pw.next);
      setPw({ current: '', next: '', confirm: '' });
      toast.success('Super Admin password changed. Use the new password at next sign-in.');
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Password change failed'); }
    finally { setBusy(false); }
  };
  return (
    <div>
      <PageHead title="Super Admin settings" sub="Your platform account. Organisation settings are edited inside Manage organisation mode." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Your account">
          <div className="mb-5">
            <ProfilePictureUpload name={user?.name} src={user?.avatar} label="Super Admin profile picture"
              onSave={async (image) => { await api.setProfilePicture('self', image); await refresh(); }} />
          </div>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-3 border-b border-line pb-2"><dt className="text-ink-secondary">Name</dt><dd className="font-bold">{user?.name}</dd></div>
            <div className="flex justify-between gap-3 border-b border-line pb-2"><dt className="text-ink-secondary">Email</dt><dd className="font-bold">{user?.email}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-ink-secondary">Role</dt><dd className="font-bold">Super Admin</dd></div>
          </dl>
          <form onSubmit={changePw} className="mt-5 space-y-3 border-t border-line pt-4">
            <p className="text-sm font-black">Change Super Admin password</p>
            <Field label="Current password"><input required type="password" className={inputCls} value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
            <Field label="New password (8+ characters)"><input required type="password" minLength={8} className={inputCls} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
            <Field label="Confirm new password"><input required type="password" minLength={8} className={inputCls} value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></Field>
            <button className={btnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
          </form>
        </Card>
        <Card title="Full management access">
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-secondary">
            <li><strong className="text-ink">Manage organisation</strong> opens any institution/company dashboard with full edit access: courses, members, sessions, attendance, reports, insights, analysis, departments/units, staff and settings.</li>
            <li>Reset any staff password from Users, or inside an organisation under Departments &amp; staff.</li>
            <li>Suspend, activate, verify, remove verification, or delete an organisation from Organisations.</li>
            <li>Every Super Admin action is recorded in the platform audit log.</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}

export function SuperSetup() {
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const [status, setStatus] = useState<{ setupAvailable: boolean; migrated: boolean } | null>(null);
  const [form, setForm] = useState({ name: 'Fidelis Emmanuel Sibe', email: 'fidetvonline@gmail.com', password: '', setupToken: '' });
  const [error, setError] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { api.superStatus().then(setStatus).catch(() => setStatus({ setupAvailable: false, migrated: false })); }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      await api.superSetup(form);
      await refresh();
      toast.success('Super Admin account created.');
      navigate('/super');
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  return (
    <div className="mx-auto max-w-md space-y-5">
      <div>
        <h1 className="text-3xl font-black">Super Admin setup</h1>
        <p className="mt-1 text-ink-secondary">
          One-time creation of the platform Super Admin account that oversees every organisation on Attendix.
          Enter the setup token configured in Cloudflare and choose a password different from your organisation admin password.
        </p>
      </div>
      {status && !status.migrated && (
        <ErrorBox error={new Error('Database migration 0007 must be applied before Super Admin setup.')} />
      )}
      {status && status.migrated && !status.setupAvailable && (
        <Card><p className="text-sm text-ink-secondary">
          Setup is not available: either the Super Admin account already exists (sign in instead) or the
          <code> SUPER_ADMIN_SETUP_TOKEN</code> secret has not been set in Cloudflare Pages.
        </p>
        <Link to="/login" className={`${btnPrimary} mt-4`}>Go to sign in</Link></Card>
      )}
      {(!status || status.setupAvailable) && (
        <Card>
          <form onSubmit={submit} className="space-y-4">
            <ErrorBox error={error} />
            <Field label="Full name"><input required className={inputCls} value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Super Admin email"><input required type="email" className={inputCls} value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <Field label="Choose Super Admin password (10+ characters)">
              <input required type="password" minLength={10} className={inputCls} value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
            <Field label="Setup token">
              <input required type="password" className={inputCls} value={form.setupToken}
                onChange={(e) => setForm({ ...form, setupToken: e.target.value })}
                placeholder="SUPER_ADMIN_SETUP_TOKEN value" /></Field>
            <button className={`${btnPrimary} w-full`} disabled={busy}>
              <ShieldCheck className="h-4 w-4" />{busy ? 'Creating…' : 'Create Super Admin account'}
            </button>
          </form>
        </Card>
      )}
    </div>
  );
}
