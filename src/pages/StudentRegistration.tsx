import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Fingerprint, Loader2, AlertTriangle, BookOpen, Check } from 'lucide-react';
import { cn } from "@/lib/utils";
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import { ACADEMIC_SESSIONS, SEMESTERS, PROGRAMMES, DEPARTMENTS, YEARS_OF_STUDY } from '@/lib/constants';
import { jsPDF } from 'jspdf';
import 'jspdf-autotable';

// Helper to convert string to Uint8Array
const bufferEncode = (value: string) => new TextEncoder().encode(value);

export default function StudentRegistration() {
  const [name, setName] = useState('');
  const [matricNo, setMatricNo] = useState('');
  const [department, setDepartment] = useState('');
  const [sessionYear, setSessionYear] = useState('');
  const [semester, setSemester] = useState('');
  const [programme, setProgramme] = useState('');
  const [yearOfStudy, setYearOfStudy] = useState('');
  
  const [availableClasses, setAvailableClasses] = useState<any[]>([]);
  const [selectedCourseIds, setSelectedCourseIds] = useState<string[]>([]);
  
  const [isRegistering, setIsRegistering] = useState(false);
  const [isInIframe, setIsInIframe] = useState(false);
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

    // Fetch available classes
    const fetchClasses = async () => {
      const { data } = await supabase
        .from('classes')
        .select('id, course_name, department, year_of_study')
        .order('course_name', { ascending: true });
      if (data) setAvailableClasses(data);
    };
    fetchClasses();
  }, []);

  const toggleCourse = (id: string) => {
    setSelectedCourseIds(prev => 
      prev.includes(id) 
        ? prev.filter(courseId => courseId !== id)
        : [...prev, id]
    );
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isRegistering) return;
    
    if (isInIframe) {
      toast.error('Please open the app in a new tab to use the biometric scanner.');
      return;
    }
    
    if (!name || !matricNo || !department || !sessionYear || !semester || !programme || !yearOfStudy) {
      toast.error('Please fill in all fields');
      return;
    }

    setIsRegistering(true);
    try {
      // Small delay to let UI update before blocking biometric prompt
      await new Promise(resolve => setTimeout(resolve, 100));

      // 1. Check if student already exists
      const normalizedMatric = matricNo.trim().toUpperCase();
      const { data: existingStudent } = await supabase
        .from('students')
        .select('id')
        .eq('matric_no', normalizedMatric)
        .single();

      if (existingStudent) {
        toast.error('Student with this Matric No is already registered.');
        setIsRegistering(false);
        return;
      }

      // 2. Trigger WebAuthn (Fingerprint/Biometric)
      if (!window.PublicKeyCredential) {
        throw new Error('Biometrics not supported on this device/browser.');
      }

      // Check if platform authenticator is available
      const isPlatformAvailable = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      
      const userId = crypto.randomUUID();
      const challenge = crypto.getRandomValues(new Uint8Array(32));

      const credential = await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: {
            name: 'Attendix Attendance System',
            id: window.location.hostname,
          },
          user: {
            id: bufferEncode(userId),
            name: normalizedMatric,
            displayName: name,
          },
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 }, // ES256
            { type: 'public-key', alg: -257 } // RS256
          ],
          authenticatorSelection: {
            authenticatorAttachment: isPlatformAvailable ? 'platform' : undefined,
            userVerification: 'required',
            residentKey: 'required',
          },
          timeout: 60000,
          attestation: 'none',
        },
      }) as PublicKeyCredential;

      if (!credential) {
        throw new Error('Registration cancelled or failed.');
      }

      // 3. Save to Supabase
      const studentData = {
        id: userId,
        name,
        matric_no: normalizedMatric,
        department,
        session_year: sessionYear,
        semester,
        programme,
        year_of_study: yearOfStudy,
        credential_id: credential.id,
      };

      const { error: studentError } = await supabase
        .from('students')
        .upsert(studentData, { onConflict: 'matric_no' });

      if (studentError) throw studentError;

      // 4. Save Enrollments
      if (selectedCourseIds.length > 0) {
        // First, clear existing enrollments for this student (if any)
        await supabase
          .from('student_enrollments')
          .delete()
          .eq('student_id', userId);

        const enrollments = selectedCourseIds.map(courseId => ({
          student_id: userId,
          class_id: courseId
        }));

        const { error: enrollError } = await supabase
          .from('student_enrollments')
          .insert(enrollments);
        
        if (enrollError) {
          console.warn('Enrollment error (table might not exist):', enrollError);
          // If the table doesn't exist, we'll still succeed with the student profile
          toast.info('Student profile created, but course enrollment failed. This might require database setup.');
        }
      }

      localStorage.setItem('attendix_student_id', userId);
      
      // 5. Generate and Download PDF
      try {
        const doc = new jsPDF();
        
        // Add Header
        doc.setFontSize(22);
        doc.setTextColor(59, 130, 246); // Primary color
        doc.text('Enrollment Certificate', 105, 20, { align: 'center' });
        
        doc.setFontSize(12);
        doc.setTextColor(100);
        doc.text('Attendix Biometric Attendance System', 105, 30, { align: 'center' });
        
        // Add Student Info
        doc.setDrawColor(229, 231, 235);
        doc.line(20, 35, 190, 35);
        
        doc.setFontSize(14);
        doc.setTextColor(31, 41, 55);
        doc.text('Student Profile', 20, 45);
        
        doc.setFontSize(10);
        doc.setTextColor(75, 85, 99);
        doc.text(`Name: ${name}`, 20, 55);
        doc.text(`Matric Number: ${normalizedMatric}`, 20, 62);
        doc.text(`Department: ${department}`, 20, 69);
        doc.text(`Programme: ${programme}`, 20, 76);
        doc.text(`Level: ${yearOfStudy}`, 20, 83);
        
        // Add Enrolled Courses
        if (selectedCourseIds.length > 0) {
          doc.setFontSize(14);
          doc.setTextColor(31, 41, 55);
          doc.text('Registered Courses', 20, 95);
          
          const enrollData = selectedCourseIds.map(id => {
            const cls = availableClasses.find(c => c.id === id);
            return [cls?.course_name || 'Unknown', cls?.department || '-', cls?.year_of_study || '-'];
          });
          
          (doc as any).autoTable({
            startY: 100,
            head: [['Course Name', 'Department', 'Level']],
            body: enrollData,
            theme: 'striped',
            headStyles: { fillColor: [59, 130, 246] },
            styles: { fontSize: 9 }
          });
        }
        
        // Add Footer
        const finalY = (doc as any).lastAutoTable?.finalY || 100;
        doc.setFontSize(8);
        doc.setTextColor(156, 163, 175);
        doc.text(`Generated on: ${new Date().toLocaleString()}`, 20, finalY + 20);
        doc.text(`Student Signature: _______________________`, 130, finalY + 20);
        
        doc.save(`Enrollment_${normalizedMatric}.pdf`);
        toast.info('Enrollment document downloaded.');
      } catch (pdfErr) {
        console.error('PDF generation error:', pdfErr);
        toast.error('Failed to generate enrollment PDF.');
      }

      toast.success('Registration successful!');
      navigate('/student/id');
    } catch (err: any) {
      console.error('Registration error:', err);
      if (err.name === 'InvalidStateError' || err.message?.includes('pending')) {
        toast.error('A biometric request is already active. Please check your device or refresh the page.');
      } else if (err.name === 'NotAllowedError') {
        toast.error('Biometric registration cancelled or timed out.');
      } else {
        toast.error(err.message || 'Failed to register.');
      }
    } finally {
      setIsRegistering(false);
    }
  };

  return (
    <div className="flex flex-col items-center justify-center flex-1 py-10">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Create Student Profile</CardTitle>
          <CardDescription>Register your academic details once to enable biometric attendance for all your courses.</CardDescription>
        </CardHeader>
        <form onSubmit={handleRegister}>
          <CardContent className="space-y-4">
            
            {isInIframe && (
              <div className="bg-amber-100 text-amber-900 p-4 rounded-md text-sm flex items-start gap-2 text-left mb-4">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                <p>
                  <strong>Preview Mode Detected:</strong> Biometric scanning is blocked inside this preview window. 
                  Please click the <strong>"Open in new tab"</strong> button at the top right to use this feature.
                </p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2 col-span-2">
                <Label htmlFor="name">Full Name</Label>
                <Input 
                  id="name" 
                  placeholder="John Doe" 
                  value={name} 
                  onChange={(e) => setName(e.target.value)} 
                  required 
                  disabled={isInIframe}
                />
              </div>
              <div className="space-y-2 col-span-2">
                <Label htmlFor="matricNo">Matric Number</Label>
                <Input 
                  id="matricNo" 
                  placeholder="CS12345" 
                  value={matricNo} 
                  onChange={(e) => setMatricNo(e.target.value)} 
                  required 
                  disabled={isInIframe}
                />
              </div>

              <div className="space-y-2">
                <Label>Session</Label>
                <Select value={sessionYear} onValueChange={setSessionYear} disabled={isInIframe} required>
                  <SelectTrigger>
                    <SelectValue placeholder="Select Session" />
                  </SelectTrigger>
                  <SelectContent>
                    {ACADEMIC_SESSIONS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>Semester</Label>
                <Select value={semester} onValueChange={setSemester} disabled={isInIframe} required>
                  <SelectTrigger>
                    <SelectValue placeholder="Select Semester" />
                  </SelectTrigger>
                  <SelectContent>
                    {SEMESTERS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>Programme</Label>
                <Select value={programme} onValueChange={setProgramme} disabled={isInIframe} required>
                  <SelectTrigger>
                    <SelectValue placeholder="Select Programme" />
                  </SelectTrigger>
                  <SelectContent>
                    {PROGRAMMES.map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>Year of Study</Label>
                <Select value={yearOfStudy} onValueChange={setYearOfStudy} disabled={isInIframe} required>
                  <SelectTrigger>
                    <SelectValue placeholder="Select Year" />
                  </SelectTrigger>
                  <SelectContent>
                    {YEARS_OF_STUDY.map(y => <SelectItem key={y} value={y}>{y}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2 col-span-2">
                <Label>Department Option</Label>
                <Select value={department} onValueChange={setDepartment} disabled={isInIframe} required>
                  <SelectTrigger className="rounded-xl">
                    <SelectValue placeholder="Select Department" />
                  </SelectTrigger>
                  <SelectContent>
                    {DEPARTMENTS.map(d => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-3 col-span-2 pt-4">
                <Label className="flex items-center gap-2 text-primary font-black uppercase tracking-widest text-[10px]">
                  <BookOpen className="w-3 h-3" />
                  Course Enrollment
                </Label>
                
                <div className="border rounded-2xl p-4 bg-accent/20 space-y-3">
                  <div className="max-h-60 overflow-y-auto space-y-1 pr-2 custom-scrollbar">
                    {availableClasses.length === 0 ? (
                      <p className="text-xs text-muted-foreground italic py-2">No courses available for selection.</p>
                    ) : (
                      availableClasses.map((cls) => (
                        <div 
                          key={cls.id}
                          onClick={() => toggleCourse(cls.id)}
                          className={cn(
                            "flex items-center justify-between p-3 rounded-xl cursor-pointer transition-all border-2",
                            selectedCourseIds.includes(cls.id) 
                              ? "bg-primary/10 border-primary/30 text-primary" 
                              : "bg-card border-transparent hover:border-accent"
                          )}
                        >
                          <div className="flex flex-col gap-0.5">
                            <span className="font-bold text-xs">{cls.course_name}</span>
                            <span className="text-[9px] opacity-60 uppercase font-black">{cls.department} • {cls.year_of_study}</span>
                          </div>
                          {selectedCourseIds.includes(cls.id) && (
                            <Check className="h-4 w-4 text-primary" />
                          )}
                        </div>
                      ))
                    )}
                  </div>
                  
                  {selectedCourseIds.length > 0 && (
                    <div className="pt-2 border-t flex flex-wrap gap-1">
                      <p className="w-full text-[9px] font-black uppercase tracking-widest opacity-60 mb-1">Selected ({selectedCourseIds.length})</p>
                      {selectedCourseIds.slice(0, 5).map(id => {
                        const cls = availableClasses.find(c => c.id === id);
                        return (
                          <Badge key={id} variant="secondary" className="text-[8px] bg-primary/20 text-primary border-none">
                            {cls?.course_name.split(' ').slice(0, 2).join(' ')}
                          </Badge>
                        );
                      })}
                      {selectedCourseIds.length > 5 && (
                        <Badge variant="outline" className="text-[8px]">+{selectedCourseIds.length - 5} more</Badge>
                      )}
                    </div>
                  )}
                </div>
                
                <p className="text-[10px] text-muted-foreground font-medium italic">
                  Select all the courses you wish to be registered for using your biometric data.
                </p>
              </div>
            </div>
          </CardContent>
          <CardFooter className="flex flex-col gap-2">
            <Button type="submit" className="w-full" disabled={isRegistering || isInIframe}>
              {isRegistering ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <Fingerprint className="w-4 h-4 mr-2" />
              )}
              {isRegistering ? 'Scanning...' : 'Scan Fingerprint'}
            </Button>
            <Button type="button" variant="ghost" className="w-full" onClick={() => navigate('/')}>
              Back to Home
            </Button>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
