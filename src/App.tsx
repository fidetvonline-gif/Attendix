import { BrowserRouter as Router, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Toaster } from 'sonner';
import { ChevronLeft, ChevronRight, ExternalLink, Fingerprint, LogOut, Menu, ShieldCheck, X } from 'lucide-react';
import { Component, Suspense, lazy, useEffect, useState, type ReactNode } from 'react';
import { AuthProvider, useAuth } from '@/lib/auth';
import { Loading } from '@/components/common';
import { Avatar, OrgLogo } from '@/components/profile-picture';
import { OUR_APPS_URL, OurAppsSidebarLink, OurAppsSwitcher } from '@/components/our-apps';
import { CheckIn, Help, Home, Login, MemberId, Register, Setup, VerifyEmail } from './pages/Public';
const Methodology = lazy(() => import('./pages/Methodology').then((m) => ({ default: m.Methodology })));
import { AnalysisPage, Audit, CompanyBoard, Courses, Dashboard, History, InsightsPage, Members, Reports, SessionLive, Sessions, Settings, staffNav, Structure, Teams } from './pages/Staff';
import { SuperAudit, SuperHealth, SuperOrganisations, SuperOverview, SuperSettings, SuperSetup, SuperShell, SuperUsers } from './pages/Super';


class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  declare props: { children: ReactNode };
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="mx-auto max-w-xl rounded-lg border border-line bg-surface p-8 text-center shadow-sm">
        <h1 className="text-2xl font-black">Something did not load</h1>
        <p className="mt-2 text-ink-secondary">A fresh copy of Attendix may fix it. Your data is safe.</p>
        <button className="mt-5 rounded-md bg-brand px-5 py-2.5 font-bold text-brand-text"
          onClick={() => { sessionStorage.removeItem('attendix-boot-retry'); location.reload(); }}>
          Reload Attendix
        </button>
      </div>
    );
  }
}

const PUBLIC_NAV = [
  { to: '/register', label: 'Register' },
  { to: '/check-in', label: 'Check-in' },
  { to: '/member/id', label: 'Digital ID' },
  { to: '/methodology', label: 'Methodology' },
  { to: '/help', label: 'Help' },
];

function Header() {
  const { user, organisation, logout } = useAuth();
  const navigate = useNavigate();
  const institution = organisation?.type === 'institution';
  const [menuOpen, setMenuOpen] = useState(false);
  const publicLinkCls = ({ isActive }: { isActive: boolean }) =>
    isActive ? 'text-brand' : 'hover:text-brand-hover';
  return (
    <header className="sticky top-0 z-50 border-b border-line bg-surface shadow-sm">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4">
        <Link to="/" className="flex items-center gap-2">
          <span className="rounded-md bg-brand p-2 text-brand-text"><Fingerprint className="h-6 w-6" /></span>
          <span className="leading-none"><span className="block text-lg font-black italic tracking-tight">ATTENDIX</span>
          <span className="text-[9px] font-black uppercase tracking-[0.2em] text-ink-secondary">Biometric attendance</span></span>
        </Link>
        <nav className="hidden items-center gap-5 text-sm font-semibold text-ink-secondary md:flex" aria-label="Main menu">
          {PUBLIC_NAV.map((item) => (
            <NavLink key={item.to} to={item.to} className={publicLinkCls}>{item.label}</NavLink>
          ))}
          <a href={OUR_APPS_URL} className="hidden hover:text-brand-hover lg:inline">Our Apps</a>
        </nav>
        <button className="rounded-md border border-line bg-surface p-2 md:hidden" aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}>
          {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
        {user ? (
          <div className="flex items-center gap-2">
            <Link to={user.role === 'super_admin' && !organisation ? '/super' : '/app'} className="hidden items-center gap-2 rounded-md bg-brand-soft px-3 py-1.5 text-sm font-bold text-brand sm:inline-flex">
              <Avatar name={user.name} src={user.avatar} size={28} />
              {user.role === 'super_admin' && !organisation ? 'Super Admin · Platform'
                : user.role === 'super_admin' ? `Super Admin managing ${organisation?.name}`
                : `${organisation?.name} · ${institution ? 'Institution' : 'Company'}`}
            </Link>
            <button className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-4 py-2 text-sm font-bold shadow-sm"
              onClick={async () => { await logout(); navigate('/'); }}>
              <LogOut className="h-4 w-4" /> Logout
            </button>
          </div>
        ) : (
          <div className="flex gap-2">
            <Link to="/login" className="rounded-md border border-line bg-surface px-4 py-2 text-sm font-bold shadow-sm">Staff sign in</Link>
            <Link to="/setup" className="hidden rounded-md bg-brand px-4 py-2 text-sm font-bold text-brand-text sm:block">Set up your organisation</Link>
          </div>
        )}
      </div>
      {menuOpen && (
        <nav className="border-t border-line bg-surface md:hidden" aria-label="Mobile menu">
          <div className="mx-auto grid max-w-7xl gap-1 px-4 py-3 text-sm font-semibold">
            {PUBLIC_NAV.map((item) => (
              <NavLink key={item.to} to={item.to} onClick={() => setMenuOpen(false)}
                className={({ isActive }) => `rounded-md px-3 py-2.5 ${isActive ? 'bg-brand text-brand-text' : 'text-ink hover:bg-brand-soft'}`}>
                {item.label}
              </NavLink>
            ))}
            <a href={OUR_APPS_URL} onClick={() => setMenuOpen(false)}
              className="flex items-center gap-1.5 rounded-md px-3 py-2.5 text-ink hover:bg-brand-soft">
              Our Apps <ExternalLink className="h-3.5 w-3.5 text-ink-secondary" />
            </a>
            {user
              ? <Link to={user.role === 'super_admin' && !organisation ? '/super' : '/app'} onClick={() => setMenuOpen(false)} className="rounded-md bg-brand px-3 py-2.5 font-bold text-brand-text">Open {user.role === 'super_admin' && !organisation ? 'Super Admin' : organisation?.name ?? 'dashboard'}</Link>
              : <><Link to="/login" onClick={() => setMenuOpen(false)} className="rounded-md border border-line px-3 py-2.5 font-bold">Staff sign in</Link>
                <Link to="/setup" onClick={() => setMenuOpen(false)} className="rounded-md bg-brand px-3 py-2.5 font-bold text-brand-text">Set up your organisation</Link></>}
          </div>
        </nav>
      )}
    </header>
  );
}

/**
 * Normal dashboard layout for staff: vertical sidebar on desktop
 * (collapsible to icons), hamburger drawer on mobile. Public pages keep
 * the top horizontal Header above.
 */
function StaffShell({ children }: { children: ReactNode }) {
  const { user, organisation, logout, managing, exitManage } = useAuth();
  const navigate = useNavigate(); const location = useLocation();
  const institution = organisation?.type === 'institution';
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('attendix-sidebar-collapsed') === '1'; } catch { return false; }
  });
  useEffect(() => { setDrawerOpen(false); }, [location.pathname, location.search]);
  useEffect(() => {
    try { localStorage.setItem('attendix-sidebar-collapsed', collapsed ? '1' : '0'); } catch { /* private mode */ }
  }, [collapsed]);
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawerOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  const isActive = (item: ReturnType<typeof staffNav>[number]) => {
    const flaggedView = location.pathname === '/app/history'
      && new URLSearchParams(location.search).get('status') === 'flagged';
    if (item.label === 'Flag review') return flaggedView;
    if (item.to === '/app/history') return location.pathname === '/app/history' && !flaggedView;
    return item.end ? location.pathname === item.to : location.pathname.startsWith(item.to);
  };
  const doLogout = async () => { await logout(); navigate('/'); };

  const sidebarBody = (compact: boolean) => (
    <>
      <div className={`border-b border-line ${compact ? 'px-2 py-3' : 'px-4 py-3'}`}>
        <Link to="/app" className={`flex items-center gap-2.5 ${compact ? 'justify-center' : ''}`} aria-label="Attendix dashboard">
          <span className="shrink-0 rounded-md bg-brand p-1.5 text-brand-text"><Fingerprint className="h-5 w-5" /></span>
          {!compact && (
            <span className="min-w-0 leading-none">
              <span className="block text-lg font-black italic tracking-tight">ATTENDIX</span>
              <span className="text-[9px] font-black uppercase tracking-[0.2em] text-ink-secondary">Biometric attendance</span>
            </span>
          )}
        </Link>
        {compact && organisation && (
          <div className="mt-2.5 flex justify-center" title={organisation.name}>
            <OrgLogo name={organisation.name} src={organisation.logo} size={30} />
          </div>
        )}
        {!compact && (
          <div className="mt-2.5 flex items-center gap-2 rounded-md border border-line bg-canvas px-2.5 py-1.5">
            <OrgLogo name={organisation?.name} src={organisation?.logo} size={28} />
            <div className="min-w-0">
              <p className="truncate text-[13px] font-bold leading-tight text-ink">{organisation?.name ?? 'Organisation'}</p>
              <p className="text-xs font-semibold text-ink-secondary">
                {institution ? 'Institution' : 'Company / parastatal'}
                {organisation?.invite_code ? ` · Code ${organisation.invite_code}` : ''}
              </p>
            </div>
          </div>
        )}
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5" aria-label="Staff dashboard menu">
        {[...new Set(staffNav(institution).map((i) => i.group))].map((group, groupIndex) => (
          <div key={group} className="mb-1 last:mb-0">
            {!compact && <p className={`px-2.5 pb-1 text-[10px] font-black uppercase tracking-widest text-ink-secondary ${groupIndex === 0 ? 'pt-0' : 'pt-2.5'}`}>{group}</p>}
            {compact && groupIndex > 0 && <div className="mx-2 my-1.5 border-t border-line" aria-hidden="true" />}
            <ul className="space-y-0.5">
              {staffNav(institution).filter((i) => i.group === group).map((item) => {
                const active = isActive(item);
                return (
                  <li key={item.label}>
                    <NavLink to={item.to} end={item.end} title={compact ? item.label : undefined}
                      aria-current={active ? 'page' : undefined}
                      className={`flex min-h-11 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] font-semibold lg:min-h-[34px] lg:py-1 ${compact ? 'justify-center px-0' : ''} ${active ? 'bg-brand-soft font-bold text-brand shadow-[inset_3px_0_0_var(--brand-primary)]' : 'text-ink-secondary hover:bg-canvas hover:text-ink'}`}>
                      <item.icon className={`h-[18px] w-[18px] shrink-0 ${active ? 'text-brand' : ''}`} />
                      {!compact && <span className="truncate">{item.label}</span>}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-line p-2.5">
        {user && (compact ? (
          <div className="mb-2 flex justify-center" title={user.name}>
            <Avatar name={user.name} src={user.avatar} size={32} />
          </div>
        ) : (
          <div className="mb-2 flex min-w-0 items-center gap-2 px-0.5">
            <Avatar name={user.name} src={user.avatar} size={32} />
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-ink">{user.name}</p>
              <p className="truncate text-xs text-ink-secondary">
                <span className="capitalize">{user.role.replace(/_/g, ' ')}</span>{user.email ? ` · ${user.email}` : ''}
              </p>
            </div>
          </div>
        ))}
        <div className={compact ? 'space-y-1' : 'grid grid-cols-2 gap-2'}>
          <Link to="/" title="View public site"
            className={`flex min-h-11 items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-semibold text-ink-secondary hover:bg-canvas hover:text-ink lg:min-h-[34px] ${compact ? 'justify-center' : 'justify-center border border-line'}`}>
            <ExternalLink className="h-4 w-4 shrink-0" />
            {!compact && 'Public site'}
          </Link>
          <button type="button" onClick={() => void doLogout()} title="Logout"
            className={`flex min-h-11 w-full items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-1.5 text-xs font-bold text-ink hover:bg-brand-soft lg:min-h-[34px] ${compact ? 'justify-center' : 'justify-center'}`}>
            <LogOut className="h-4 w-4 shrink-0" />
            {!compact && 'Logout'}
          </button>
        </div>
        <OurAppsSidebarLink compact={compact} />
      </div>
    </>
  );

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink">
      {/* Desktop: vertical sidebar */}
      <aside className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-line bg-surface transition-[width] lg:flex ${collapsed ? 'w-16' : 'w-60'}`}
        aria-label="Staff sidebar">
        {sidebarBody(collapsed)}
        <button type="button" onClick={() => setCollapsed((v) => !v)}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed}
          className="flex min-h-[34px] items-center justify-center gap-1.5 border-t border-line px-2 py-1.5 text-xs font-bold text-ink-secondary hover:bg-canvas hover:text-ink">
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <><ChevronLeft className="h-4 w-4" /> Collapse</>}
        </button>
      </aside>

      {/* Mobile: top bar + drawer */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b border-line bg-surface px-4 lg:hidden">
          <button type="button" className="rounded-md border border-line bg-surface p-2" aria-label="Open dashboard menu"
            aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)}>
            <Menu className="h-5 w-5" />
          </button>
          {organisation?.logo
            ? <OrgLogo name={organisation.name} src={organisation.logo} size={32} />
            : <span className="rounded-md bg-brand p-1.5 text-brand-text"><Fingerprint className="h-5 w-5" /></span>}
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-sm font-black">{organisation?.name ?? 'Attendix'}</span>
            <span className="block text-xs font-semibold text-ink-secondary">{institution ? 'Institution dashboard' : 'Company dashboard'}</span>
          </span>
        </div>
        {drawerOpen && (
          <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Dashboard menu">
            <button type="button" aria-label="Close dashboard menu" className="absolute inset-0 h-full w-full bg-ink/40"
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
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 pb-10 sm:px-5 lg:px-6 lg:py-6">
          {managing && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-md border border-brand bg-brand-soft px-4 py-3" role="status">
              <p className="flex items-center gap-2 text-sm font-bold text-brand">
                <ShieldCheck className="h-5 w-5 shrink-0" />
                Super Admin managing {organisation?.name} — full edit access. Every action is audit-logged.
              </p>
              <button type="button" className="rounded-md bg-brand px-4 py-2 text-sm font-bold text-brand-text"
                onClick={async () => { await exitManage(); navigate('/super/organisations'); }}>
                Exit manage mode
              </button>
            </div>
          )}
          {children}
        </main>
        <footer className="border-t border-line bg-surface py-6">
          <div className="mx-auto max-w-7xl px-4 text-sm text-ink-secondary sm:px-6 lg:px-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p><strong className="text-ink">Attendix</strong> · Passkey + 300-metre geofence + rotating codes + Artificial Intelligence insights</p>
              <p>© {new Date().getFullYear()} FideTV Media Studio · Engineered in Nigeria</p>
            </div>
            <OurAppsSwitcher className="mt-3 border-t border-line pt-3" />
          </div>
        </footer>
      </div>
    </div>
  );
}


function StaffGuard({ children, type }: { children: ReactNode; type?: 'institution' | 'company' }) {
  const { user, organisation, loading, managing } = useAuth();
  const location = useLocation();
  if (loading) return <Loading text="Checking your session…" />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (user.role === 'super_admin' && !managing) return <Navigate to="/super" replace />;
  if (type && organisation?.type !== type) return <Navigate to="/app" replace />;
  return <>{children}</>;
}
function SuperGuard({ children }: { children: ReactNode }) {
  const { user, loading, managing } = useAuth();
  const location = useLocation();
  if (loading) return <Loading text="Checking your session…" />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (user.role !== 'super_admin') return <Navigate to="/app" replace />;
  // While managing an organisation, stay in its dashboard; Exit returns here.
  if (managing) return <Navigate to="/app" replace />;
  return <SuperShell>{children}</SuperShell>;
}
function LegacySession() {
  const { sessionId } = useParams();
  return <Navigate to={`/app/sessions/${sessionId}`} replace />;
}

function AppContent() {
  const { user, managing } = useAuth();
  const location = useLocation();
  const staffRoute = location.pathname === '/app' || location.pathname.startsWith('/app/');
  const superRoute = (location.pathname === '/super' || location.pathname.startsWith('/super/'))
    && location.pathname !== '/super/setup';
  const routes = (
        <ErrorBoundary><Routes>
          <Route path="/" element={<Home />} />
          <Route path="/setup" element={<Setup />} />
          <Route path="/login" element={<Login />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/register" element={<Register />} />
          <Route path="/check-in" element={<CheckIn />} />
          <Route path="/clock-in" element={<Navigate to="/check-in?type=staff" replace />} />
          <Route path="/member/id" element={<MemberId />} />
          <Route path="/student/courses" element={<MemberId />} />
          <Route path="/help" element={<Help />} />
          <Route path="/methodology" element={<Suspense fallback={<Loading text="Loading methodology…" />}><Methodology /></Suspense>} />

          <Route path="/app" element={<StaffGuard><Dashboard /></StaffGuard>} />
          <Route path="/app/courses" element={<StaffGuard type="institution"><Courses /></StaffGuard>} />
          <Route path="/app/teams" element={<StaffGuard type="company"><Teams /></StaffGuard>} />
          <Route path="/app/members" element={<StaffGuard><Members /></StaffGuard>} />
          <Route path="/app/sessions" element={<StaffGuard type="institution"><Sessions /></StaffGuard>} />
          <Route path="/app/sessions/:sessionId" element={<StaffGuard type="institution"><SessionLive /></StaffGuard>} />
          <Route path="/app/board" element={<StaffGuard type="company"><CompanyBoard /></StaffGuard>} />
          <Route path="/app/history" element={<StaffGuard><History /></StaffGuard>} />
          <Route path="/app/reports" element={<StaffGuard><Reports /></StaffGuard>} />
          <Route path="/app/insights" element={<StaffGuard><InsightsPage /></StaffGuard>} />
          <Route path="/app/analysis" element={<StaffGuard><AnalysisPage /></StaffGuard>} />
          <Route path="/app/structure" element={<StaffGuard><Structure /></StaffGuard>} />
          <Route path="/app/audit" element={<StaffGuard><Audit /></StaffGuard>} />
          <Route path="/app/settings" element={<StaffGuard><Settings /></StaffGuard>} />

          <Route path="/super/setup" element={<SuperSetup />} />
          <Route path="/super" element={<SuperGuard><SuperOverview /></SuperGuard>} />
          <Route path="/super/organisations" element={<SuperGuard><SuperOrganisations /></SuperGuard>} />
          <Route path="/super/users" element={<SuperGuard><SuperUsers /></SuperGuard>} />
          <Route path="/super/audit" element={<SuperGuard><SuperAudit /></SuperGuard>} />
          <Route path="/super/health" element={<SuperGuard><SuperHealth /></SuperGuard>} />
          <Route path="/super/settings" element={<SuperGuard><SuperSettings /></SuperGuard>} />

          {/* Legacy routes from the previous release */}
          <Route path="/student/register" element={<Navigate to="/register?type=institution" replace />} />
          <Route path="/student/check-in" element={<Navigate to="/check-in" replace />} />
          <Route path="/student/id" element={<Navigate to="/member/id" replace />} />
          <Route path="/lecturer/login" element={<Navigate to="/login" replace />} />
          <Route path="/lecturer/dashboard" element={<Navigate to="/app" replace />} />
          <Route path="/lecturer/session/:sessionId" element={<LegacySession />} />
          <Route path="/lecturer/history" element={<Navigate to="/app/history" replace />} />
          <Route path="/lecturer/students" element={<Navigate to="/app/members" replace />} />
          <Route path="/lecturer/analytics/:classId" element={<Navigate to="/app/reports" replace />} />
          <Route path="/admin/dashboard" element={<Navigate to="/app" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes></ErrorBoundary>
  );
  // Signed-in staff pages use the vertical sidebar dashboard layout;
  // public pages keep the top horizontal header.
  if (staffRoute && user && (user.role !== 'super_admin' || managing)) {
    return <><StaffShell>{routes}</StaffShell><Toaster position="top-center" richColors /></>;
  }
  if (superRoute && user?.role === 'super_admin') {
    return <>{routes}<Toaster position="top-center" richColors /></>;
  }
  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-canvas font-sans text-ink">
      <Header />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 pb-16">
        {routes}
      </main>
      <footer className="relative border-t border-line bg-surface py-8">
        <div className="mx-auto max-w-7xl px-4 text-sm text-ink-secondary">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p><strong className="text-ink">Attendix</strong> · Passkey + 300-metre geofence + rotating codes + Artificial Intelligence insights</p>
            <p>© {new Date().getFullYear()} FideTV Media Studio · Engineered in Nigeria</p>
          </div>
          <OurAppsSwitcher className="mt-3 border-t border-line pt-3" />
        </div>
      </footer>
      <Toaster position="top-center" richColors />
    </div>
  );
}

export default function App() {
  return <Router><AuthProvider><AppContent /></AuthProvider></Router>;
}
