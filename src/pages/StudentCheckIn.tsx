import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Fingerprint, Loader2, CheckCircle2, XCircle, AlertTriangle, MapPin, ArrowRight } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import { calculateDistance } from '@/lib/utils';
import { ATTENDANCE_RADIUS_METERS } from '@/lib/constants';
import { format } from 'date-fns';

export default function StudentCheckIn() {
  const [isCheckingIn, setIsCheckingIn] = useState(false);
  const [status, setStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [isInIframe, setIsInIframe] = useState(false);
  const [activeSessions, setActiveSessions] = useState<any[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [studentProfile, setStudentProfile] = useState<any>(null);
  const [step, setStep] = useState<'auth' | 'select' | 'confirm'>('auth');
  
  const navigate = useNavigate();

  useEffect(() => {
    // Detect if the app is running inside an iframe
    const checkIframe = () => {
      try {
        return window.self !== window.top;
      } catch (e) {
        return true;
      }
    };
    if (checkIframe()) {
      setIsInIframe(true);
    }
  }, []);

  const handleCheckIn = async () => {
    if (isCheckingIn) return;
    
    if (isInIframe) {
      toast.error('Please open the app in a new tab to use the biometric scanner.');
      return;
    }

    setIsCheckingIn(true);
    setStatus('idle');
    setMessage('');

    try {
      // 1. Prompt for fingerprint (Passkey) - This identifies WHO the student is
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const credential = await navigator.credentials.get({
        publicKey: {
          challenge,
          rpId: window.location.hostname,
          userVerification: 'required',
          timeout: 60000,
        },
      }) as PublicKeyCredential;

      if (!credential) throw new Error('Authentication failed or cancelled.');

      // 2. Find student by credential ID
      // Pass 1: Try with enrollments
      let { data: student, error: studentError } = await supabase
        .from('students')
        .select(`
          *,
          student_enrollments (class_id)
        `)
        .eq('credential_id', credential.id)
        .maybeSingle();

      // Pass 2: Fallback
      if (studentError || !student) {
        const { data: fallbackData, error: fallbackError } = await supabase
          .from('students')
          .select('*')
          .eq('credential_id', credential.id)
          .maybeSingle();
        
        if (fallbackError || !fallbackData) {
          throw new Error('Fingerprint not recognized. Please register first.');
        }
        student = fallbackData;
      }

      setStudentProfile(student);

      // 3. Find active sessions
      const { data: sessions, error: sessionError } = await supabase
        .from('sessions')
        .select('id, class_id, created_at, latitude, longitude, location_accuracy, classes(course_name, department, session_year, semester, programme, year_of_study)')
        .eq('is_active', true);

      if (sessionError || !sessions || sessions.length === 0) {
        throw new Error('No active attendance sessions found right now.');
      }

      // Filter sessions
      const enrolledClassIds = (student.student_enrollments || []).map((e: any) => e.class_id);
      
      const matchingSessions = sessions.filter(session => {
        const cls = session.classes as any;
        if (!cls) return false;
        
        // If student has explicit enrollments, only match those courses
        if (enrolledClassIds.length > 0) {
          return enrolledClassIds.includes(session.class_id);
        }

        // Fallback: match by profile criteria (dept, level, etc.)
        const deptMatch = !cls.department || cls.department === 'All' || cls.department === student.department;
        const programmeMatch = !cls.programme || cls.programme === student.programme;
        const yearMatch = !cls.year_of_study || cls.year_of_study === student.year_of_study;
        return deptMatch && programmeMatch && yearMatch;
      });

      if (matchingSessions.length === 0) {
          throw new Error(`No active classes found matching your profile (${student.department}).`);
      }

      setActiveSessions(matchingSessions);
      
      if (matchingSessions.length === 1) {
        // If only one session, proceed automatically
        performAttendance(matchingSessions[0], student);
      } else {
        // Multiple sessions - let user pick
        setStep('select');
        setIsCheckingIn(false);
      }
    } catch (err: any) {
      handleError(err);
    }
  };

  const handleError = (err: any) => {
    console.error(err);
    setStatus('error');
    setIsCheckingIn(false);
    if (err.name === 'InvalidStateError' || err.message?.includes('pending')) {
      setMessage('A biometric request is already active.');
    } else if (err.name === 'NotAllowedError') {
      setMessage('Biometric scan cancelled.');
    } else {
      setMessage(err.message || 'Failed to check in.');
    }
    toast.error('Check-in failed');
  };

  const performAttendance = async (session: any, student: any) => {
    setIsCheckingIn(true);
    try {
      // Geolocation check
      let studentLat: number | null = null;
      let studentLon: number | null = null;
      let studentAccuracy: number | null = null;

      if (session.latitude && session.longitude) {
        toast.loading('Verifying location...');
        const position = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: 10000,
            maximumAge: 0
          });
        });
        studentLat = position.coords.latitude;
        studentLon = position.coords.longitude;
        studentAccuracy = position.coords.accuracy;

        const distance = calculateDistance(session.latitude, session.longitude, studentLat, studentLon);
        
        // Dynamic radius calculation: base radius + lecturer's error + student's error
        const sessionAccuracy = session.location_accuracy || 0;
        const totalPermittedRadius = ATTENDANCE_RADIUS_METERS + sessionAccuracy + studentAccuracy;

        if (distance > totalPermittedRadius) {
          throw new Error(`Location verification failed. You are ${Math.round(distance)}m away from the lecturer's position. (Permitted: ${Math.round(totalPermittedRadius)}m including GPS error margins).`);
        }
      }

      // Check if already checked in
      const { data: existing } = await supabase
        .from('attendance')
        .select('id')
        .eq('session_id', session.id)
        .eq('student_id', student.id)
        .maybeSingle(); // Changed from single() to handle no results gracefully

      if (existing) {
        setStatus('success');
        setMessage(`Already checked in for ${session.classes.course_name}.`);
        setStep('confirm');
        return;
      }

      const { error } = await supabase.from('attendance').insert({
        session_id: session.id,
        student_id: student.id,
        status: 'present',
        latitude: studentLat,
        longitude: studentLon,
        location_accuracy: studentAccuracy,
      });

      if (error) throw error;

      setStatus('success');
      setMessage(`Successfully checked in for ${session.classes.course_name}`);
      setStep('confirm');
      toast.success('Attendance recorded!');
    } catch (err: any) {
      handleError(err);
    } finally {
      setIsCheckingIn(false);
      toast.dismiss();
    }
  };

  return (
    <div className="flex flex-col items-center justify-center flex-1 py-12 animate-in fade-in slide-in-from-bottom-4 duration-700">
      <Card className="w-full max-w-md border-none shadow-2xl shadow-black/5 bg-card/50 backdrop-blur-md overflow-hidden rounded-3xl">
        <div className="h-2 bg-primary/20 w-full"></div>
        <CardHeader className="text-center space-y-2 pt-8">
          <CardTitle className="text-3xl font-black tracking-tight">
            {step === 'select' ? 'Select Class' : 'Check-In'}
          </CardTitle>
          <CardDescription className="text-base font-medium px-4">
            {step === 'select' ? 'Multiple sessions are active for your department. Which class are you attending?' : 'Mark your attendance for the active class using biometric verification.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col items-center justify-center py-10 space-y-8">
          
          {isInIframe && (
            <div className="bg-amber-500/10 border border-amber-500/20 text-amber-700 p-6 rounded-2xl text-sm flex items-start gap-3 text-left mx-4">
              <AlertTriangle className="w-6 h-6 shrink-0 text-amber-600" />
              <div className="space-y-1">
                <p className="font-black uppercase tracking-widest text-[10px]">Preview Mode Detected</p>
                <p className="font-medium opacity-80 leading-relaxed">
                  Biometric scanning is blocked inside this preview window. 
                  Please click the <strong>"Open in new tab"</strong> button at the top right to use this feature.
                </p>
              </div>
            </div>
          )}

          {step === 'auth' && (
            <div className="relative group">
              <div className={`absolute -inset-4 rounded-full blur-2xl transition-all duration-500 opacity-20 group-hover:opacity-40 ${
                status === 'success' ? 'bg-green-500' : status === 'error' ? 'bg-red-500' : 'bg-primary'
              }`}></div>
              
              <div className={`relative p-10 rounded-full transition-all duration-500 shadow-xl ${
                status === 'success' ? 'bg-green-500/10 text-green-600' : 
                status === 'error' ? 'bg-red-500/10 text-red-600' : 
                'bg-primary/10 text-primary'
              }`}>
                {status === 'idle' && <Fingerprint className="w-20 h-20 animate-pulse" />}
                {status === 'success' && <CheckCircle2 className="w-20 h-20" />}
                {status === 'error' && <XCircle className="w-20 h-20" />}
              </div>
            </div>
          )}

          {step === 'select' && (
            <div className="w-full space-y-3 px-4">
              {activeSessions.map((session) => (
                <button
                  key={session.id}
                  onClick={() => performAttendance(session, studentProfile)}
                  className="w-full p-4 rounded-2xl border border-border bg-card hover:bg-primary/5 hover:border-primary/50 transition-all text-left flex items-center justify-between group"
                >
                  <div>
                    <p className="font-black text-sm text-primary uppercase tracking-tight">{(session.classes as any).course_name}</p>
                    <p className="text-xs text-muted-foreground font-medium">Started at {format(new Date(session.created_at), 'h:mm a')}</p>
                  </div>
                  <div className="p-2 rounded-lg bg-accent opacity-0 group-hover:opacity-100 transition-opacity">
                    <ArrowRight className="w-4 h-4 text-primary" />
                  </div>
                </button>
              ))}
            </div>
          )}

          {step === 'confirm' && (
             <div className="relative group">
                <div className="absolute -inset-4 rounded-full blur-2xl bg-green-500 opacity-20"></div>
                <div className="relative p-10 rounded-full bg-green-500/10 text-green-600 shadow-xl">
                  <CheckCircle2 className="w-20 h-20" />
                </div>
             </div>
          )}

          {message && (
            <div className={`px-6 py-3 rounded-xl text-sm font-bold text-center transition-all ${
              status === 'success' ? 'bg-green-500/10 text-green-700' : 'bg-red-500/10 text-red-700'
            }`}>
              {message}
            </div>
          )}

        </CardContent>
        <CardFooter className="flex flex-col gap-3 pb-8 px-8">
           {step === 'auth' ? (
              <Button 
                onClick={handleCheckIn} 
                className="w-full h-14 rounded-2xl font-black uppercase tracking-widest shadow-lg shadow-primary/20 hover:shadow-primary/30 transition-all text-base" 
                disabled={isCheckingIn || isInIframe}
              >
                {isCheckingIn ? (
                  <Loader2 className="w-6 h-6 mr-3 animate-spin" />
                ) : (
                  <Fingerprint className="w-6 h-6 mr-3" />
                )}
                {isCheckingIn ? 'Scanning...' : 'Verify & Check-In'}
              </Button>
           ) : step === 'confirm' ? (
              <Button 
                onClick={() => navigate('/student/id')} 
                className="w-full h-14 rounded-2xl font-black uppercase tracking-widest bg-green-600 hover:bg-green-700 shadow-lg shadow-green-500/20 text-base"
              >
                View Digital ID
              </Button>
           ) : (
              <Button 
                variant="ghost" 
                className="w-full h-12 rounded-xl font-bold" 
                onClick={() => setStep('auth')}
              >
                Back to Authentication
              </Button>
           )}
          <Button variant="ghost" className="w-full h-12 rounded-xl font-bold text-muted-foreground hover:text-primary transition-colors" onClick={() => navigate('/')}>
            Cancel & Return Home
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
