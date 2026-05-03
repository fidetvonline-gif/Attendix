import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Loader2, ArrowLeft, Calendar, Clock, Users, Search, Download, FileSpreadsheet } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import { format, isAfter, isBefore, startOfDay, endOfDay } from 'date-fns';
import { DEPARTMENTS } from '@/lib/constants';

export default function AttendanceHistory() {
  const [sessions, setSessions] = useState<any[]>([]);
  const [filteredSessions, setFilteredSessions] = useState<any[]>([]);
  const [classes, setClasses] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  
  // Filters
  const [selectedClass, setSelectedClass] = useState<string>('all');
  const [selectedDepartment, setSelectedDepartment] = useState<string>('all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [sortBy, setSortBy] = useState<string>('desc');
  const [isExporting, setIsExporting] = useState(false);
  const [searchParams] = useSearchParams();

  const navigate = useNavigate();

  useEffect(() => {
    const classIdParam = searchParams.get('classId');
    if (classIdParam) {
      setSelectedClass(classIdParam);
    }
  }, [searchParams]);

  useEffect(() => {
    const fetchHistory = async () => {
      try {
        const { data: { user }, error: authError } = await supabase.auth.getUser();
        if (authError || !user) {
          navigate('/lecturer/login');
          return;
        }

        const isUserAdmin = user.email === 'fidelissibe@gmail.com' || user.user_metadata?.role === 'admin';

        // Fetch classes: admins see all, lecturers see only theirs
        let classesQuery = supabase.from('classes').select('*');
        if (!isUserAdmin) {
          classesQuery = classesQuery.eq('lecturer_id', user.id);
        }

        const { data: classesData, error: classesError } = await classesQuery;

        if (classesError) throw classesError;
        setClasses(classesData || []);

        // Fetch all sessions for these classes
        const classIds = classesData?.map(c => c.id) || [];
        
        if (classIds.length > 0) {
          const { data: sessionsData, error: sessionsError } = await supabase
            .from('sessions')
            .select('*, classes(course_name, department)')
            .in('class_id', classIds)
            .order('start_time', { ascending: false });

          if (sessionsError) throw sessionsError;
          
          // For each session, fetch the attendance count
          const sessionsWithCounts = await Promise.all((sessionsData || []).map(async (session) => {
            const { count, error: countError } = await supabase
              .from('attendance')
              .select('*', { count: 'exact', head: true })
              .eq('session_id', session.id);
              
            return {
              ...session,
              attendance_count: count || 0
            };
          }));

          setSessions(sessionsWithCounts);
          setFilteredSessions(sessionsWithCounts);
        } else {
          setSessions([]);
          setFilteredSessions([]);
        }

      } catch (err: any) {
        console.error(err);
        toast.error('Failed to load attendance history');
      } finally {
        setIsLoading(false);
      }
    };

    fetchHistory();
  }, [navigate]);

  // Apply filters and sorting
  useEffect(() => {
    let result = [...sessions];

    // Filter by class
    if (selectedClass !== 'all') {
      result = result.filter(s => s.class_id === selectedClass);
    }

    // Filter by department
    if (selectedDepartment !== 'all') {
      result = result.filter(s => s.classes?.department === selectedDepartment);
    }

    // Filter by date range
    if (startDate) {
      const start = startOfDay(new Date(startDate));
      result = result.filter(s => isAfter(new Date(s.start_time), start) || new Date(s.start_time).getTime() === start.getTime());
    }
    if (endDate) {
      const end = endOfDay(new Date(endDate));
      result = result.filter(s => isBefore(new Date(s.start_time), end) || new Date(s.start_time).getTime() === end.getTime());
    }

    // Sort
    result.sort((a, b) => {
      const dateA = new Date(a.start_time).getTime();
      const dateB = new Date(b.start_time).getTime();
      return sortBy === 'desc' ? dateB - dateA : dateA - dateB;
    });

    setFilteredSessions(result);
  }, [sessions, selectedClass, startDate, endDate, sortBy]);

  const handleExportCSV = async () => {
    if (filteredSessions.length === 0) {
      toast.error('No sessions to export');
      return;
    }

    setIsExporting(true);
    try {
      const sessionIds = filteredSessions.map(s => s.id);
      
      // Fetch all attendance for these sessions with student and class details
      const { data, error } = await supabase
        .from('attendance')
        .select(`
          timestamp,
          status,
          students (name, matric_no, department),
          sessions (classes (course_name))
        `)
        .in('session_id', sessionIds)
        .order('timestamp', { ascending: false });

      if (error) throw error;

      if (!data || data.length === 0) {
        toast.info('No attendance records found for the selected sessions');
        return;
      }

      // Create CSV
      const header = "Student Name,Matric Number,Student Department,Course,Status,Date,Time\n";
      const rows = data.map(item => {
        const student = (item.students as any);
        const course = (item.sessions as any)?.classes?.course_name;
        const date = format(new Date(item.timestamp), 'yyyy-MM-dd');
        const time = format(new Date(item.timestamp), 'HH:mm:ss');
        
        return `"${student?.name || ''}","${student?.matric_no || ''}","${student?.department || ''}","${course || ''}","${item.status}","${date}","${time}"`;
      }).join('\n');

      const csvContent = header + rows;
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.setAttribute("href", url);
      link.setAttribute("download", `Attendance_History_Report_${format(new Date(), 'yyyy-MM-dd')}.csv`);
      link.style.visibility = 'hidden';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      
      toast.success(`Exported ${data.length} records successfully`);
    } catch (err: any) {
      console.error(err);
      toast.error('Failed to export CSV: ' + err.message);
    } finally {
      setIsExporting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center flex-1">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="flex flex-col flex-1 py-6 space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" onClick={() => navigate('/lecturer/dashboard')}>
          <ArrowLeft className="w-5 h-5" />
        </Button>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Attendance History</h1>
          <p className="text-muted-foreground">View past sessions and records</p>
        </div>
      </div>

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <h2 className="text-lg font-semibold">
          Results ({filteredSessions.length})
        </h2>
        <Button 
          onClick={handleExportCSV} 
          disabled={isExporting || filteredSessions.length === 0}
          className="gap-2 font-bold rounded-xl"
        >
          {isExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          Export CSV ({filteredSessions.length} sessions)
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <Search className="w-4 h-4" />
            Filter & Sort
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label>Class</Label>
              <Select value={selectedClass} onValueChange={setSelectedClass}>
                <SelectTrigger>
                  <SelectValue placeholder="All Classes" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Classes</SelectItem>
                  {classes.map(c => (
                    <SelectItem key={c.id} value={c.id}>{c.course_name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            
            <div className="space-y-2">
              <Label>Department</Label>
              <Select value={selectedDepartment} onValueChange={setSelectedDepartment}>
                <SelectTrigger>
                  <SelectValue placeholder="All Departments" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Departments</SelectItem>
                  {DEPARTMENTS.map(dept => (
                    <SelectItem key={dept} value={dept}>{dept}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            
            <div className="space-y-2">
              <Label>Sort By</Label>
              <Select value={sortBy} onValueChange={setSortBy}>
                <SelectTrigger>
                  <SelectValue placeholder="Sort order" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="desc">Newest First</SelectItem>
                  <SelectItem value="asc">Oldest First</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Start Date</Label>
              <Input 
                type="date" 
                value={startDate} 
                onChange={(e) => setStartDate(e.target.value)} 
              />
            </div>
            <div className="space-y-2">
              <Label>End Date</Label>
              <Input 
                type="date" 
                value={endDate} 
                onChange={(e) => setEndDate(e.target.value)} 
              />
            </div>
          </div>
          
          <div className="flex justify-end pt-2">
            <Button 
              variant="outline" 
              size="sm" 
              onClick={() => {
                setSelectedClass('all');
                setSelectedDepartment('all');
                setStartDate('');
                setEndDate('');
                setSortBy('desc');
              }}
            >
              Reset Filters
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="space-y-4">
        <h2 className="text-lg font-semibold">
          Results ({filteredSessions.length})
        </h2>

        {filteredSessions.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="flex flex-col items-center justify-center py-10 text-center">
              <p className="text-muted-foreground">No sessions found matching your filters.</p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredSessions.map((session) => (
              <Card 
                key={session.id} 
                className="cursor-pointer hover:border-primary transition-colors"
                onClick={() => navigate(`/lecturer/session/${session.id}`)}
              >
                <CardContent className="p-4 flex flex-col gap-3">
                  <div className="flex justify-between items-start">
                    <div>
                      <h3 className="font-semibold text-lg flex items-center gap-2">
                        {session.classes?.course_name}
                        {session.classes?.department && session.classes.department !== 'All' && (
                          <Badge variant="secondary" className="text-[10px] h-5">{session.classes.department}</Badge>
                        )}
                      </h3>
                      <div className="flex items-center text-sm text-muted-foreground mt-1">
                        <Calendar className="w-3.5 h-3.5 mr-1.5" />
                        {format(new Date(session.start_time), 'MMM d, yyyy')}
                      </div>
                    </div>
                    {session.is_active ? (
                      <Badge className="bg-green-600">Live</Badge>
                    ) : (
                      <Badge variant="secondary">Closed</Badge>
                    )}
                  </div>
                  
                  <div className="flex items-center gap-4 text-sm mt-2 pt-3 border-t">
                    <div className="flex items-center text-muted-foreground">
                      <Clock className="w-4 h-4 mr-1.5" />
                      {format(new Date(session.start_time), 'h:mm a')}
                      {session.end_time && ` - ${format(new Date(session.end_time), 'h:mm a')}`}
                    </div>
                    <div className="flex items-center font-medium">
                      <Users className="w-4 h-4 mr-1.5 text-primary" />
                      {session.attendance_count} Present
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
