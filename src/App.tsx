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
import Methodology from './pages/Methodology';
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
    <div className="min-h-screen bg-neutral-50 flex flex-col font-sans overflow-x-hidden w-full relative">
      <SplashScreen isLoading={isAppLoading} />
      <header className="glass sticky top-0 z-50 shadow-sm border-b border-white/20 w-full">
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
            <Link to="/methodology" className="text-sm font-medium text-muted-foreground hover:text-primary transition-colors">Methodology</Link>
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
          <Route path="/methodology" element={<Methodology />} />
        </Routes>
      </main>

      <footer className="py-12 bg-white border-t border-neutral-100 mt-auto relative overflow-hidden w-full">
        <div className="absolute top-0 right-0 w-64 h-64 bg-primary/5 blur-[100px] -z-10 rounded-full translate-x-1/2 -translate-y-1/2 pointer-events-none"></div>
        <div className="max-w-5xl mx-auto px-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-x-8 gap-y-10 mb-12">
            <div className="col-span-2 md:col-span-1 flex flex-col gap-4">
              <Link to="/" className="flex items-center gap-2 group transition-all self-start">
                <div className="bg-primary p-1.5 rounded-xl shadow-lg shadow-primary/20 group-hover:scale-110 transition-transform duration-300">
                  <Fingerprint className="w-5 h-5 text-primary-foreground" />
                </div>
                <div className="flex flex-col">
                  <span className="font-black text-xl leading-none tracking-tight italic">ATTENDIX</span>
                  <span className="text-[7px] font-black uppercase tracking-[0.2em] text-primary leading-none mt-1">Fidetvmedia Studio</span>
                </div>
              </Link>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Premium biometric attendance ecosystem engineered for precision performance.
              </p>
            </div>

            <div className="space-y-4">
              <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-primary/70">Navigation</h4>
              <nav className="flex flex-col gap-2">
                <Link to="/student/register" className="text-sm font-medium text-muted-foreground hover:text-primary transition-colors">Registration</Link>
                <Link to="/student/check-in" className="text-sm font-medium text-muted-foreground hover:text-primary transition-colors">Check-in</Link>
                <Link to="/student/id" onClick={handleIDClick} className="text-sm font-medium text-muted-foreground hover:text-primary transition-colors">Digital ID</Link>
              </nav>
            </div>

            <div className="space-y-4">
              <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-primary/70">Management</h4>
              <nav className="flex flex-col gap-2">
                <Link to="/lecturer/login" className="text-sm font-medium text-muted-foreground hover:text-primary transition-colors">Lecturer</Link>
                <Link to="/help" className="text-sm font-medium text-muted-foreground hover:text-primary transition-colors">Support</Link>
                <Link to="/methodology" className="text-sm font-medium text-muted-foreground hover:text-primary transition-colors">Methodology</Link>
              </nav>
            </div>

            <div className="space-y-4">
              <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-primary/70">Connect</h4>
              <div className="flex flex-col gap-2">
                <a href="https://wa.me/2348108889805" target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-muted-foreground hover:text-primary transition-colors">WhatsApp</a>
                <a href="mailto:fidelissibe@gmail.com" className="text-sm font-medium text-muted-foreground hover:text-primary transition-colors">Engineering</a>
              </div>
            </div>
          </div>

          <div className="pt-8 border-t border-neutral-100 flex flex-col md:flex-row items-center justify-between gap-6 text-center md:text-left">
            <div className="space-y-1">
              <p className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">© 2026 Attendix System</p>
              <p className="text-[9px] text-muted-foreground/50 font-mono">Precision engineered in Nigeria and licensed under Fidetvmedia Studio</p>
            </div>
            
            <div className="flex items-center gap-2 group cursor-default">
              <span className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">Powered By</span>
              <span className="text-sm font-black italic bg-gradient-to-r from-primary to-primary/60 bg-clip-text text-transparent group-hover:scale-105 transition-transform">Fidetvmedia Studio</span>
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
