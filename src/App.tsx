import { BrowserRouter as Router, Routes, Route, Link, useLocation } from 'react-router-dom';
import { Toaster } from 'sonner';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/lib/supabase';
import Home from './pages/Home';
import StudentRegistration from './pages/StudentRegistration';
import StudentCheckIn from './pages/StudentCheckIn';
import StudentID from './pages/StudentID';
import LecturerLogin from './pages/LecturerLogin';
import LecturerDashboard from './pages/LecturerDashboard';
import ClassSession from './pages/ClassSession';
import AttendanceHistory from './pages/AttendanceHistory';
import RegisteredStudents from './pages/RegisteredStudents';
import StudentAnalytics from './pages/StudentAnalytics';
import AdminDashboard from './pages/AdminDashboard';
import AdminRoute from './components/AdminRoute';
import PWAInstallPrompt from './components/PWAInstallPrompt';
import Help from './pages/Help';
import { Fingerprint, HelpCircle, ShieldCheck, Sparkles } from 'lucide-react';
import { SplashScreen } from './components/SplashScreen';

function AppContent() {
  const [isAdmin, setIsAdmin] = useState(false);
  const [isAppLoading, setIsAppLoading] = useState(true);
  const location = useLocation();

  useEffect(() => {
    // Artificial delay for splash screen or wait for critical data
    const timer = setTimeout(() => {
      setIsAppLoading(false);
    }, 2500);

    const checkAdmin = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      const isUserAdmin = user?.email === 'fidelissibe@gmail.com' || user?.user_metadata?.role === 'admin';
      setIsAdmin(!!isUserAdmin);
    };

    checkAdmin();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      const isUserAdmin = session?.user?.email === 'fidelissibe@gmail.com' || session?.user?.user_metadata?.role === 'admin';
      setIsAdmin(!!isUserAdmin);
    });

    return () => subscription.unsubscribe();
  }, []);

  const handleIDClick = () => {
    if (location.pathname === '/student/id') {
      window.dispatchEvent(new CustomEvent('attendix-reset-id'));
    }
  };

  return (
    <div className="min-h-screen bg-neutral-50 flex flex-col font-sans">
      <SplashScreen isLoading={isAppLoading} />
      <header className="glass sticky top-0 z-50 shadow-sm border-b border-white/20">
        <div className="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2 group transition-all">
            <div className="bg-primary p-1.5 rounded-xl shadow-lg shadow-primary/20 group-hover:scale-110 transition-transform duration-300">
              <Fingerprint className="w-6 h-6 text-primary-foreground" />
            </div>
            <div className="flex flex-col">
              <span className="font-black text-xl leading-none tracking-tight bg-gradient-to-br from-foreground to-foreground/60 bg-clip-text text-transparent italic">ATTENDIX</span>
            </div>
          </Link>
          <nav className="hidden sm:flex items-center gap-6">
            <Link to="/help" className="text-sm font-medium text-muted-foreground hover:text-primary transition-colors">Help</Link>
            <Link 
              to="/student/id" 
              onClick={handleIDClick}
              className="text-sm font-medium text-muted-foreground hover:text-primary transition-colors"
            >
              Student ID
            </Link>
            {isAdmin && (
              <Link to="/admin/dashboard" className="text-sm font-bold text-primary flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary/5 hover:bg-primary/10 transition-all">
                <ShieldCheck className="w-4 h-4" />
                Admin
              </Link>
            )}
            <Link to="/lecturer/login" className="text-sm font-medium text-muted-foreground hover:text-primary transition-colors">Lecturer Portal</Link>
          </nav>
        </div>
      </header>

      <main className="flex-1 flex flex-col max-w-5xl mx-auto w-full p-4 pb-12">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/student/register" element={<StudentRegistration />} />
          <Route path="/student/check-in" element={<StudentCheckIn />} />
          <Route path="/student/id" element={<StudentID />} />
          <Route path="/lecturer/login" element={<LecturerLogin />} />
          <Route path="/lecturer/dashboard" element={<LecturerDashboard />} />
          <Route path="/lecturer/session/:sessionId" element={<ClassSession />} />
          <Route path="/lecturer/history" element={<AttendanceHistory />} />
          <Route path="/lecturer/students" element={<RegisteredStudents />} />
          <Route path="/lecturer/analytics/:classId" element={<StudentAnalytics />} />
          <Route path="/admin/dashboard" element={
            <AdminRoute>
              <AdminDashboard />
            </AdminRoute>
          } />
          <Route path="/help" element={<Help />} />
        </Routes>
      </main>

      <footer className="py-16 bg-white border-t border-neutral-100 mt-auto overflow-hidden relative">
        <div className="absolute top-0 right-0 w-64 h-64 bg-primary/5 blur-[100px] -z-10 rounded-full translate-x-1/2 -translate-y-1/2"></div>
        <div className="max-w-5xl mx-auto px-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-12 mb-16">
            <div className="flex flex-col gap-6 col-span-1 sm:col-span-2 lg:col-span-1">
              <Link to="/" className="flex items-center gap-2 group transition-all self-start">
                <div className="bg-primary p-1.5 rounded-xl shadow-lg shadow-primary/20 group-hover:scale-110 transition-transform duration-300">
                  <Fingerprint className="w-5 h-5 text-primary-foreground" />
                </div>
                <div className="flex flex-col">
                  <span className="font-black text-xl leading-none tracking-tight italic">ATTENDIX</span>
                  <span className="text-[7px] font-black uppercase tracking-[0.2em] text-primary leading-none mt-1">Fidetvmedia Studio</span>
                </div>
              </Link>
              <p className="text-sm text-muted-foreground leading-relaxed max-w-xs">
                A professional-grade biometric attendance system engineered for precision and security. Built with passion by <span className="font-bold text-foreground underline decoration-primary/30 underline-offset-4 pointer-events-none">Fidetvmedia Studio</span>.
              </p>
              <div className="flex items-center gap-2">
                <Badge variant="secondary" className="text-[10px] uppercase tracking-widest font-black py-0.5 px-2 bg-neutral-100 hover:bg-neutral-200 border-none">Enterprise v2.1</Badge>
                <div className="h-4 w-px bg-neutral-200"></div>
                <div className="flex gap-2">
                  <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse"></div>
                  <span className="text-[10px] font-bold text-neutral-400 font-mono">SYSTEM ACTIVE</span>
                </div>
              </div>
            </div>

            <div className="space-y-6">
              <h4 className="text-xs font-black uppercase tracking-[0.2em] text-primary">Application</h4>
              <nav className="flex flex-col gap-3">
                <Link to="/student/register" className="text-sm font-semibold text-muted-foreground hover:text-primary transition-all hover:translate-x-1">Student Registration</Link>
                <Link to="/student/check-in" className="text-sm font-semibold text-muted-foreground hover:text-primary transition-all hover:translate-x-1">Real-time Check-in</Link>
                <Link to="/student/id" onClick={handleIDClick} className="text-sm font-semibold text-muted-foreground hover:text-primary transition-all hover:translate-x-1">Digital Student ID</Link>
              </nav>
            </div>

            <div className="space-y-6">
              <h4 className="text-xs font-black uppercase tracking-[0.2em] text-primary">Resources</h4>
              <nav className="flex flex-col gap-3">
                <Link to="/help" className="text-sm font-semibold text-muted-foreground hover:text-primary transition-all hover:translate-x-1">Help Center</Link>
                <Link to="/lecturer/login" className="text-sm font-semibold text-muted-foreground hover:text-primary transition-all hover:translate-x-1">Lecturer Portal</Link>
                <Link to="/admin/dashboard" className="text-sm font-semibold text-muted-foreground hover:text-primary transition-all hover:translate-x-1">Administration</Link>
              </nav>
            </div>

            <div className="space-y-6">
              <h4 className="text-xs font-black uppercase tracking-[0.2em] text-primary">Support</h4>
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-1">
                  <span className="text-[10px] font-black text-muted-foreground uppercase">WhatsApp Direct</span>
                  <a href="https://wa.me/2348108889805" target="_blank" rel="noopener noreferrer" className="text-sm font-bold hover:text-primary transition-colors flex items-center gap-2">
                    Connect on WhatsApp
                    <Sparkles className="w-3 h-3 text-accent" />
                  </a>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-[10px] font-black text-muted-foreground uppercase">Engineering</span>
                  <a href="mailto:help.fidetv@gmail.com" className="text-sm font-bold hover:text-primary transition-colors break-all">fidelissibe@gmail.com</a>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-10 border-t border-neutral-100 flex flex-col md:flex-row items-center justify-between gap-6">
            <div className="flex flex-col items-center md:items-start gap-1">
              <p className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">© 2026 Attendix System</p>
              <p className="text-[9px] text-muted-foreground/60 font-mono">Designed & Developed in Nigeria • Licensed to Fidetvmedia</p>
            </div>
            
            <div className="flex items-center gap-6">
              <div className="flex flex-col items-end">
                <span className="text-[9px] font-black text-muted-foreground uppercase tracking-widest">Crafted By</span>
                <span className="text-sm font-black italic bg-gradient-to-r from-primary to-primary/60 bg-clip-text text-transparent">Fidetvmedia Studio</span>
              </div>
              <div className="hidden sm:block w-10 h-10 bg-neutral-50 rounded-full border border-neutral-100 flex items-center justify-center">
                <Fingerprint className="w-5 h-5 text-neutral-300" />
              </div>
            </div>
          </div>
        </div>
      </footer>
      <Toaster position="top-center" />
      <PWAInstallPrompt />
    </div>
  );
}

export default function App() {
  return (
    <Router>
      <AppContent />
    </Router>
  );
}
