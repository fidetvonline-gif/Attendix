import { BrowserRouter as Router, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Toaster } from 'sonner';
import { Fingerprint, LogOut } from 'lucide-react';
import { Component, Suspense, lazy, type ReactNode } from 'react';
import { AuthProvider, useAuth } from '@/lib/auth';
import { Loading } from '@/components/common';
import { CheckIn, ClockIn, Help, Home, Login, MemberId, Register, Setup } from './pages/Public';
const Methodology = lazy(() => import('./pages/Methodology').then((m) => ({ default: m.Methodology })));
import { Audit, CompanyBoard, Courses, Dashboard, History, InsightsPage, Members, Reports, SessionLive, Sessions, staffNav, Structure, Teams } from './pages/Staff';


class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  declare props: { children: ReactNode };
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="mx-auto max-w-xl rounded-3xl border border-slate-200 bg-white/90 p-8 text-center shadow-sm">
        <h1 className="text-2xl font-black">Something did not load</h1>
        <p className="mt-2 text-slate-600">A fresh copy of Attendix may fix it. Your data is safe.</p>
        <button className="mt-5 rounded-2xl bg-indigo-600 px-5 py-2.5 font-bold text-white"
          onClick={() => { sessionStorage.removeItem('attendix-boot-retry'); location.reload(); }}>
          Reload Attendix
        </button>
      </div>
    );
  }
}

function Header() {
  const { user, organisation, logout } = useAuth();
  const navigate = useNavigate(); const location = useLocation();
  const institution = organisation?.type === 'institution';
  return (
    <header className="sticky top-0 z-50 border-b border-white/40 bg-white/70 shadow-sm backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4">
        <Link to="/" className="flex items-center gap-2">
          <span className="rounded-2xl bg-indigo-600 p-2 text-white shadow-lg shadow-indigo-600/30"><Fingerprint className="h-6 w-6" /></span>
          <span className="leading-none"><span className="block text-xl font-black italic tracking-tight">ATTENDIX</span>
          <span className="text-[9px] font-black uppercase tracking-[0.2em] text-indigo-600">Biometric attendance</span></span>
        </Link>
        <nav className="hidden items-center gap-5 text-sm font-semibold text-slate-600 md:flex">
          <Link className="hover:text-indigo-800" to="/register">Register</Link>
          <Link className="hover:text-indigo-800" to="/check-in">Check-in</Link>
          <Link className="hover:text-indigo-800" to="/clock-in">Clock-in</Link>
          <Link className="hover:text-indigo-800" to="/member/id">Digital ID</Link>
          <Link className="hover:text-indigo-800" to="/help">Help</Link>
          <Link className="hover:text-indigo-800" to="/methodology">Methodology</Link>
        </nav>
        {user ? (
          <div className="flex items-center gap-2">
            <Link to="/app" className="hidden rounded-xl bg-indigo-600/10 px-3 py-2 text-sm font-black text-indigo-700 sm:block">
              {organisation?.name} · {institution ? 'Institution' : 'Company'}
            </Link>
            <button className="inline-flex items-center gap-1 rounded-2xl border-2 border-slate-200 bg-white px-4 py-2 text-sm font-bold shadow-sm"
              onClick={async () => { await logout(); navigate('/'); }}>
              <LogOut className="h-4 w-4" /> Logout
            </button>
          </div>
        ) : (
          <div className="flex gap-2">
            <Link to="/login" className="rounded-2xl border-2 border-slate-200 bg-white px-4 py-2 text-sm font-bold shadow-sm">Staff sign in</Link>
            <Link to="/setup" className="hidden rounded-2xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white shadow-lg shadow-indigo-600/20 sm:block">Set up</Link>
          </div>
        )}
      </div>
      {user && location.pathname.startsWith('/app') && (
        <nav className="border-t border-slate-100">
          <div className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 py-2">
            {staffNav(institution).map((item) => (
              <NavLink key={item.to} to={item.to} end={item.end}
                className={({ isActive }) => `inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-bold ${isActive ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/25' : 'text-slate-600 hover:bg-indigo-600/10 hover:text-indigo-700'}`}>
                <item.icon className="h-4 w-4" />{item.label}
              </NavLink>
            ))}
          </div>
        </nav>
      )}
    </header>
  );
}

function StaffGuard({ children, type }: { children: ReactNode; type?: 'institution' | 'company' }) {
  const { user, organisation, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loading text="Checking your session…" />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (type && organisation?.type !== type) return <Navigate to="/app" replace />;
  return <>{children}</>;
}
function LegacySession() {
  const { sessionId } = useParams();
  return <Navigate to={`/app/sessions/${sessionId}`} replace />;
}

function AppContent() {
  return (
    <div className="relative flex min-h-screen flex-col overflow-x-hidden bg-[oklch(0.99_0.005_240)] font-sans text-slate-900"><div aria-hidden className="pointer-events-none absolute -top-40 left-1/2 h-[560px] w-[820px] max-w-[110vw] -translate-x-1/2 rounded-full bg-indigo-600/10 blur-[120px]" />
      <Header />
      <main className="relative mx-auto w-full max-w-7xl flex-1 px-4 py-8 pb-16">
        <ErrorBoundary><Routes>
          <Route path="/" element={<Home />} />
          <Route path="/setup" element={<Setup />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/check-in" element={<CheckIn />} />
          <Route path="/clock-in" element={<ClockIn />} />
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
          <Route path="/app/structure" element={<StaffGuard><Structure /></StaffGuard>} />
          <Route path="/app/audit" element={<StaffGuard><Audit /></StaffGuard>} />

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
      </main>
      <footer className="relative border-t border-white/40 bg-white/70 py-8 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 text-sm text-slate-500">
          <p><strong className="text-slate-900">Attendix</strong> · Passkey + 300-metre geofence + rotating codes + Artificial Intelligence insights</p>
          <p>© {new Date().getFullYear()} FideTV Media Studio · Engineered in Nigeria</p>
        </div>
      </footer>
      <Toaster position="top-center" richColors />
    </div>
  );
}

export default function App() {
  return <Router><AuthProvider><AppContent /></AuthProvider></Router>;
}
