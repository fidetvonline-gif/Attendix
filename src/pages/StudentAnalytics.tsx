import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { 
  Loader2, 
  ArrowLeft, 
  TrendingUp, 
  TrendingDown, 
  Minus, 
  AlertTriangle, 
  CheckCircle2, 
  BrainCircuit,
  BarChart3,
  Users,
  Search,
  Download,
  FileText,
  Clock,
  Info,
  Calendar
} from 'lucide-react';
import { 
  Dialog, 
  DialogContent, 
  DialogDescription, 
  DialogHeader, 
  DialogTitle, 
  DialogTrigger,
  DialogFooter
} from '@/components/ui/dialog';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import { getStudentAnalytics, StudentRiskProfile } from '@/services/analyticsService';
import { format } from 'date-fns';
import { 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  Cell,
  PieChart,
  Pie
} from 'recharts';
import { Input } from '@/components/ui/input';

export default function StudentAnalytics() {
  const { classId } = useParams<{ classId: string }>();
  const [profiles, setProfiles] = useState<StudentRiskProfile[]>([]);
  const [filteredProfiles, setFilteredProfiles] = useState<StudentRiskProfile[]>([]);
  const [classData, setClassData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    if (!classId) return;

    const fetchData = async () => {
      try {
        const { data: cls } = await supabase
          .from('classes')
          .select('*')
          .eq('id', classId)
          .single();
        
        setClassData(cls);

        const analytics = await getStudentAnalytics(classId);
        setProfiles(analytics);
        setFilteredProfiles(analytics);
      } catch (err) {
        console.error(err);
        toast.error('Failed to load analytics');
      } finally {
        setIsLoading(false);
      }
    };

    fetchData();
  }, [classId]);

  useEffect(() => {
    const query = searchQuery.toLowerCase();
    setFilteredProfiles(
      profiles.filter(p => 
        p.name.toLowerCase().includes(query) || 
        p.matric_no.toLowerCase().includes(query)
      )
    );
  }, [searchQuery, profiles]);

  const [selectedStudent, setSelectedStudent] = useState<StudentRiskProfile | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);

  const handleExportCSV = () => {
    if (profiles.length === 0) return;

    // Create CSV content
    // Header
    let csv = "Student Name,Matric Number,Department,Total Sessions,Attended,Rate,Trend,Risk Level,Check-in Timestamps\n";
    
    profiles.forEach(p => {
      const timestamps = p.checkins.map(c => format(new Date(c.timestamp), 'yyyy-MM-dd HH:mm')).join('; ');
      csv += `"${p.name}","${p.matric_no}","${p.department}",${p.total_sessions},${p.total_attended},"${p.attendance_rate}%","${p.trend}","${p.risk_level}","${timestamps}"\n`;
    });

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `Attendance_Report_${classData?.course_name || 'Class'}_${format(new Date(), 'yyyy-MM-dd')}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success('Report exported successfully');
  };

  const riskStats = [
    { name: 'High Risk', value: profiles.filter(p => p.risk_level === 'high').length, color: '#ef4444' },
    { name: 'Medium Risk', value: profiles.filter(p => p.risk_level === 'medium').length, color: '#f59e0b' },
    { name: 'Low Risk', value: profiles.filter(p => p.risk_level === 'low').length, color: '#10b981' },
  ].filter(s => s.value > 0);

  const attendanceRanges = [
    { range: '0-20%', count: profiles.filter(p => p.attendance_rate <= 20).length },
    { range: '21-40%', count: profiles.filter(p => p.attendance_rate > 20 && p.attendance_rate <= 40).length },
    { range: '41-60%', count: profiles.filter(p => p.attendance_rate > 40 && p.attendance_rate <= 60).length },
    { range: '61-80%', count: profiles.filter(p => p.attendance_rate > 60 && p.attendance_rate <= 80).length },
    { range: '81-100%', count: profiles.filter(p => p.attendance_rate > 80).length },
  ];

  if (isLoading) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center space-y-4">
        <div className="relative">
          <Loader2 className="w-12 h-12 animate-spin text-primary" />
          <BrainCircuit className="w-6 h-6 text-primary absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
        </div>
        <div className="text-center">
          <p className="font-bold text-lg animate-pulse">Analyzing Student Patterns...</p>
          <p className="text-sm text-muted-foreground">Gemini AI is generating success predictions</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col flex-1 py-8 space-y-8 animate-in fade-in duration-700">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" onClick={() => navigate('/lecturer/dashboard')} className="rounded-full">
          <ArrowLeft className="w-5 h-5" />
        </Button>
        <div>
          <h1 className="text-3xl font-black tracking-tighter flex items-center gap-2">
            Predictive Analytics
            <Badge variant="outline" className="bg-primary/5 text-primary border-primary/20 font-black uppercase text-[10px] tracking-widest">
              AI Powered
            </Badge>
          </h1>
          <p className="text-muted-foreground font-medium">{classData?.course_name} • Success Prediction Report</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <Card className="md:col-span-2 border-none shadow-2xl shadow-black/5 bg-card/50 backdrop-blur-sm">
          <CardHeader>
            <CardTitle className="text-lg font-black flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-primary" />
              Attendance Distribution
            </CardTitle>
            <CardDescription>Number of students per attendance range</CardDescription>
          </CardHeader>
          <CardContent className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={attendanceRanges}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(0,0,0,0.05)" />
                <XAxis dataKey="range" axisLine={false} tickLine={false} tick={{ fontSize: 12, fontWeight: 600 }} />
                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fontWeight: 600 }} />
                <Tooltip 
                  contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 10px 15px -3px rgba(0,0,0,0.1)' }}
                  cursor={{ fill: 'rgba(0,0,0,0.02)' }}
                />
                <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                  {attendanceRanges.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={index < 2 ? '#ef4444' : index < 4 ? '#f59e0b' : '#10b981'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="border-none shadow-2xl shadow-black/5 bg-card/50 backdrop-blur-sm">
          <CardHeader>
            <CardTitle className="text-lg font-black flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-500" />
              Risk Summary
            </CardTitle>
            <CardDescription>Overall student success risk levels</CardDescription>
          </CardHeader>
          <CardContent className="h-[300px] flex flex-col items-center justify-center">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={riskStats}
                  cx="50%"
                  cy="50%"
                  innerRadius={60}
                  outerRadius={80}
                  paddingAngle={5}
                  dataKey="value"
                >
                  {riskStats.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
            <div className="flex gap-4 mt-4">
              {riskStats.map(s => (
                <div key={s.name} className="flex items-center gap-1.5">
                  <div className="w-3 h-3 rounded-full" style={{ backgroundColor: s.color }}></div>
                  <span className="text-xs font-bold">{s.name}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="border-none shadow-2xl shadow-black/5 bg-card/50 backdrop-blur-sm overflow-hidden">
        <CardHeader className="border-b pb-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <CardTitle className="text-xl font-black tracking-tight flex items-center gap-2">
                <Users className="w-5 h-5 text-primary" />
                Student Risk Profiles
              </CardTitle>
              <CardDescription>AI-generated predictions and interventions</CardDescription>
            </div>
            <div className="flex flex-col md:flex-row md:items-center gap-4">
              <div className="relative w-full md:w-72">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input 
                  placeholder="Search students..." 
                  className="pl-9 rounded-xl border-none bg-accent/50 focus-visible:ring-primary"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <Button 
                onClick={handleExportCSV}
                className="gap-2 bg-primary hover:bg-primary/90 text-primary-foreground font-bold rounded-xl"
              >
                <Download className="w-4 h-4" />
                Export CSV
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                    <TableRow className="hover:bg-transparent border-b border-border/50">
                      <TableHead className="font-black text-[10px] uppercase tracking-widest pl-6">Student</TableHead>
                      <TableHead className="font-black text-[10px] uppercase tracking-widest text-center">Sessions</TableHead>
                      <TableHead className="font-black text-[10px] uppercase tracking-widest">Attendance Rate</TableHead>
                      <TableHead className="font-black text-[10px] uppercase tracking-widest">Trend</TableHead>
                      <TableHead className="font-black text-[10px] uppercase tracking-widest">Risk Level</TableHead>
                      <TableHead className="font-black text-[10px] uppercase tracking-widest">Actions</TableHead>
                    </TableRow>
              </TableHeader>
              <TableBody>
                {filteredProfiles.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="h-32 text-center text-muted-foreground font-medium">
                      No students found matching your criteria.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredProfiles.map((p) => (
                    <TableRow key={p.student_id} className="group hover:bg-accent/30 transition-colors border-b border-border/50">
                      <TableCell className="pl-6 py-4">
                        <div className="space-y-0.5">
                          <p className="font-bold text-sm">{p.name}</p>
                          <p className="text-[10px] font-mono opacity-60">{p.matric_no}</p>
                        </div>
                      </TableCell>
                      <TableCell className="text-center font-bold text-sm">
                        <Badge variant="outline" className="bg-primary/5 border-primary/20 text-primary">
                          {p.total_attended} / {p.total_sessions}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <div className="w-16 h-1.5 bg-accent rounded-full overflow-hidden">
                            <div 
                              className={`h-full rounded-full ${
                                p.attendance_rate < 40 ? 'bg-destructive' : 
                                p.attendance_rate < 70 ? 'bg-amber-500' : 'bg-green-500'
                              }`}
                              style={{ width: `${p.attendance_rate}%` }}
                            ></div>
                          </div>
                          <span className="text-xs font-black">{p.attendance_rate}%</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        {p.trend === 'improving' ? (
                          <Badge variant="success" className="bg-green-500/10 text-green-600 border-green-500/20 gap-1 font-bold">
                            <TrendingUp className="w-3 h-3" /> Improving
                          </Badge>
                        ) : p.trend === 'declining' ? (
                          <Badge variant="destructive" className="bg-destructive/10 text-destructive border-destructive/20 gap-1 font-bold">
                            <TrendingDown className="w-3 h-3" /> Declining
                          </Badge>
                        ) : (
                          <Badge variant="secondary" className="bg-accent text-muted-foreground gap-1 font-bold">
                            <Minus className="w-3 h-3" /> Stable
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge 
                          className={`font-black uppercase text-[9px] tracking-widest ${
                            p.risk_level === 'high' ? 'bg-destructive text-destructive-foreground' :
                            p.risk_level === 'medium' ? 'bg-amber-500 text-white' :
                            'bg-green-500 text-white'
                          }`}
                        >
                          {p.risk_level}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Button 
                          variant="ghost" 
                          size="sm" 
                          className="rounded-lg hover:bg-primary/10 hover:text-primary gap-2 font-bold"
                          onClick={() => {
                            setSelectedStudent(p);
                            setIsDetailOpen(true);
                          }}
                        >
                          <Info className="w-4 h-4" />
                          Details
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={isDetailOpen} onOpenChange={setIsDetailOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto p-0 border-none shadow-2xl rounded-2xl">
          {selectedStudent && (
            <div className="flex flex-col">
              <div className={`p-8 text-white ${
                selectedStudent.risk_level === 'high' ? 'bg-destructive' :
                selectedStudent.risk_level === 'medium' ? 'bg-amber-500' :
                'bg-green-600'
              }`}>
                <div className="flex justify-between items-start">
                  <div className="space-y-1">
                    <p className="text-[10px] font-black uppercase tracking-widest opacity-80">Student Profile</p>
                    <h2 className="text-3xl font-black tracking-tight">{selectedStudent.name}</h2>
                    <p className="font-mono text-sm opacity-90">{selectedStudent.matric_no} • {selectedStudent.department}</p>
                  </div>
                  <Badge className="bg-white/20 text-white border-white/30 backdrop-blur-md uppercase font-black text-[10px] tracking-widest">
                    {selectedStudent.risk_level} Risk
                  </Badge>
                </div>
              </div>

              <div className="p-8 space-y-8 bg-card">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-4">
                    <h3 className="text-sm font-black uppercase tracking-widest text-muted-foreground flex items-center gap-2">
                      <BrainCircuit className="w-4 h-4 text-primary" />
                      AI Performance Prediction
                    </h3>
                    <Card className="bg-primary/5 border-primary/20 shadow-none">
                      <CardContent className="p-4 space-y-4">
                        <div className="space-y-2">
                          <p className="text-xs font-bold text-primary uppercase tracking-widest">Insight</p>
                          <p className="text-sm font-medium leading-relaxed italic">"{selectedStudent.prediction}"</p>
                        </div>
                        <div className="space-y-2 pt-3 border-t border-primary/10">
                          <p className="text-xs font-bold text-primary uppercase tracking-widest">Action Plan</p>
                          <p className="text-sm font-bold leading-tight">{selectedStudent.advice}</p>
                        </div>
                      </CardContent>
                    </Card>
                  </div>

                  <div className="space-y-4">
                    <h3 className="text-sm font-black uppercase tracking-widest text-muted-foreground flex items-center gap-2">
                      <Clock className="w-4 h-4 text-primary" />
                      Attendance Summary
                    </h3>
                    <div className="grid grid-cols-2 gap-4">
                      <div className="p-4 rounded-xl bg-accent/50 text-center space-y-1">
                        <p className="text-[10px] font-black uppercase tracking-widest opacity-60">Attended</p>
                        <p className="text-2xl font-black">{selectedStudent.total_attended}</p>
                        <p className="text-[10px] font-medium opacity-60">Out of {selectedStudent.total_sessions}</p>
                      </div>
                      <div className="p-4 rounded-xl bg-accent/50 text-center space-y-1">
                        <p className="text-[10px] font-black uppercase tracking-widest opacity-60">Current Rate</p>
                        <div className="flex items-center justify-center gap-2">
                          <p className="text-2xl font-black">{selectedStudent.attendance_rate}%</p>
                          {selectedStudent.trend === 'improving' ? <TrendingUp className="w-4 h-4 text-green-500" /> : <TrendingDown className="w-4 h-4 text-destructive" />}
                        </div>
                        <p className="text-[10px] font-medium opacity-60 uppercase">{selectedStudent.trend} trend</p>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="space-y-4">
                  <h3 className="text-sm font-black uppercase tracking-widest text-muted-foreground flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-primary" />
                    Complete Check-in Log
                  </h3>
                  <div className="bg-accent/30 rounded-xl p-4">
                    {selectedStudent.checkins.length === 0 ? (
                      <p className="text-sm text-center text-muted-foreground py-4 italic">No attendance records found for this student.</p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {selectedStudent.checkins.map((c, i) => (
                          <div key={i} className="flex items-center justify-between p-3 bg-card rounded-lg border border-border/50 shadow-sm">
                            <div className="flex items-center gap-3">
                              <div className="bg-primary/10 p-2 rounded-lg">
                                <CheckCircle2 className="w-4 h-4 text-primary" />
                              </div>
                              <div className="space-y-0.5">
                                <p className="text-[11px] font-bold">{format(new Date(c.timestamp), 'MMMM d, yyyy')}</p>
                                <p className="text-[9px] font-medium text-muted-foreground">{format(new Date(c.timestamp), 'h:mm a')}</p>
                              </div>
                            </div>
                            <Badge variant="outline" className="text-[8px] font-mono opacity-60 leading-none h-4">
                              {c.session_id.slice(0, 8)}
                            </Badge>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex justify-end pt-4">
                  <Button variant="default" onClick={() => setIsDetailOpen(false)} className="rounded-xl font-black uppercase tracking-widest px-8">
                    Done
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
