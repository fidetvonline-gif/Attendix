import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { toast } from 'sonner';
import {
  Building2, CalendarClock, ClipboardList, Download, FileSpreadsheet, Flag, GraduationCap, LayoutDashboard,
  MapPin, Play, Plus, ScanLine, Sparkles, Square, Trash2, Upload, Users,
} from 'lucide-react';
import { api } from '@/lib/api';
import { loadInstitutionIndex, findInstitutionByProfileCode, profileCodeOf, searchInstitutions } from '@/lib/institutions';
import {
  parseCourseCsv, validateCourseRows, existingCourseCodes,
  buildCourseTemplate, courseTemplateFilename, MAX_BULK_COURSE_ROWS,
} from '../../worker/lib/course-import.js';
import type { InstitutionOption } from '@/lib/institutions';
import { useAuth } from '@/lib/auth';
import { fmtDateTime, getLocation } from '@/lib/device';
import { btnDanger, btnPrimary, btnSecondary, Card, Empty, ErrorBox, Field, inputCls, Loading, Reasons, Stat, StatusBadge, useAsync, usePolling } from '@/components/common';
import type { AttendanceRecord, Course, Member, SessionRecord, Team } from '@/lib/types';

const isInstitution = () => useAuth().organisation?.type === 'institution';
const memberWord = (institution: boolean) => institution ? 'Students' : 'Employees';
const memberSingular = (institution: boolean) => institution ? 'Student' : 'Employee';

export function Dashboard() {
  const { organisation, user } = useAuth();
  const institution = organisation?.type === 'institution';
  const { data, error, loading } = useAsync(() => api.dashboard(), []);
  const [insights, setInsights] = useState<any>(null);
  useEffect(() => { api.insights().then(setInsights).catch(() => setInsights(null)); }, []);
  if (loading) return <Loading text="Loading dashboard…" />;
  const s = data?.stats;
  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-black uppercase tracking-widest text-emerald-800">{institution ? 'Institution interface' : 'Company / parastatal interface'}</p>
      <h1 className="text-3xl font-black">{organisation?.name}</h1>
      <p className="text-neutral-500">Welcome, {user?.name} ({user?.role}). Invite code: <strong className="font-mono text-neutral-900">{organisation?.invite_code ?? '—'}</strong>
      {institution && organisation?.profile_code && <> · {organisation.profile_regulator} profile code: <strong className="font-mono text-neutral-900">{organisation.profile_code}</strong></>}</p></div>
      <div className="flex gap-2">
        {institution ? <Link className={btnPrimary} to="/app/sessions"><Play className="h-4 w-4" /> Start session</Link>
          : <Link className={btnPrimary} to="/app/board"><ClipboardList className="h-4 w-4" /> Live board</Link>}
        <Link className={btnSecondary} to="/app/insights"><Sparkles className="h-4 w-4" /> Insights</Link>
      </div>
    </div>
    <ErrorBox error={error} />
    {institution && !organisation?.profile_code && user?.role === 'admin' && <LinkInstitutionProfile />}
    {s && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label={memberWord(institution)} value={s.members} />
      {institution ? <><Stat label="Courses" value={s.courses} /><Stat label="Live sessions" value={s.activeSessions} /></>
        : <><Stat label="Teams / shifts" value={s.teams} /><Stat label="Present today" value={s.presentToday} hint={`${s.lateToday} late · ${s.absentToday} not clocked in`} /></>}
      <Stat label="Flagged for review" value={s.flagged} hint="Human decision required" />
      <Stat label="Attendance today" value={s.todayAttendance} />
    </div>}
    <div className="grid gap-5 lg:grid-cols-2">
      <Card title="Recent attendance" action={<Link className="text-sm font-bold text-emerald-800" to="/app/history">View history</Link>}>
        {data?.recent.length ? <div className="space-y-2">{data.recent.map((a) => (
          <div key={a.id} className="flex items-center justify-between gap-2 rounded-xl border border-neutral-100 px-3 py-2">
            <span className="text-sm"><strong>{a.member_name}</strong> <span className="text-neutral-400">{a.external_id}</span><br /><span className="text-xs text-neutral-500 capitalize">{a.kind.replace('_', ' ')} · {fmtDateTime(a.timestamp)}</span></span>
            <StatusBadge status={a.status} />
          </div>))}</div> : <Empty text="No attendance yet. Start a session or ask staff to clock in." />}
      </Card>
      <InsightsPanel compact initial={insights} />
    </div>
  </div>;
}

/** Existing institution accounts link their NBTE/NUC profile code once,
 *  so students can find the school by name and duplicates are prevented. */
function LinkInstitutionProfile() {
  const { organisation, refresh } = useAuth();
  const [regulator, setRegulator] = useState<'NBTE' | 'NUC'>('NBTE');
  const [code, setCode] = useState('');
  const [index, setIndex] = useState<InstitutionOption[]>([]);
  const [found, setFound] = useState<InstitutionOption | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => { loadInstitutionIndex().then(({ institutions }) => setIndex(institutions)).catch(() => {}); }, []);
  const results = useMemo(() => searchInstitutions(index, query, 8), [index, query]);
  const verify = () => {
    const inst = findInstitutionByProfileCode(index, regulator, code) as InstitutionOption | null;
    setFound(inst);
    setError(inst ? null : new Error('Profile code not found. Check the code, or search by institution name to find it.'));
  };
  const pick = (inst: InstitutionOption) => { setRegulator(inst.regulator); setCode(profileCodeOf(inst)); setFound(inst); setQuery(''); setError(null); };
  const link = async () => {
    if (!found) return;
    setBusy(true); setError(null);
    try {
      await api.linkInstitutionProfile({
        profileCode: profileCodeOf(found), profileRegulator: found.regulator,
        institutionName: found.n, institutionType: found.t,
        institutionState: found.s, institutionOwnership: found.o,
      });
      toast.success(`Linked ${found.n} (${found.regulator} profile code ${profileCodeOf(found)}). Students can now find your school by name.`);
      await refresh();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return <Card title="Link your institution profile code"
    subtitle={`${organisation?.name ?? 'Your institution'} was set up before profile codes. Link it once so students find your school by name and no duplicate account can be created.`}>
    <div className="space-y-3">
      <ErrorBox error={error} />
      <div className="flex gap-2">
        <select className="rounded-xl border border-neutral-300 px-2 text-sm font-bold" value={regulator}
          onChange={(e) => { setRegulator(e.target.value as 'NBTE' | 'NUC'); setFound(null); }}>
          <option value="NBTE">NBTE</option><option value="NUC">NUC</option>
        </select>
        <input className={inputCls} value={code} placeholder="Institution profile code e.g. 100253"
          onChange={(e) => { setCode(e.target.value); setFound(null); }} />
        <button type="button" className={btnSecondary} disabled={!index.length} onClick={verify}>Verify</button>
      </div>
      <Field label="Or search by institution name">
        <input className={inputCls} value={query} placeholder="Search institution name…" onChange={(e) => setQuery(e.target.value)} />
      </Field>
      {query.trim().length >= 2 && <div className="max-h-48 space-y-1 overflow-y-auto">
        {results.map((inst) => (
          <button key={`${inst.regulator}-${inst.id}`} type="button" onClick={() => pick(inst)}
            className="block w-full rounded-xl border border-neutral-200 px-3 py-2 text-left text-sm hover:border-emerald-700 hover:bg-emerald-50">
            <strong>{inst.n}</strong> <span className="text-neutral-500">· {inst.t} · {inst.regulator} code {profileCodeOf(inst)}</span>
          </button>))}
      </div>}
      {found && <div className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-900">
        {found.n} · {found.t} · {found.o}{found.s ? ` · ${found.s}` : ''} · {found.regulator} profile code {profileCodeOf(found)}
        <div className="mt-3"><button type="button" className={btnPrimary} disabled={busy} onClick={() => void link()}>{busy ? 'Linking…' : 'Link this profile to my account'}</button></div>
      </div>}
    </div>
  </Card>;
}

export function InsightsPanel({ compact = false, initial }: { compact?: boolean; initial?: any }) {
  const [data, setData] = useState<any>(initial ?? null);
  const [error, setError] = useState<unknown>(null); const [loading, setLoading] = useState(!initial);
  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await api.insights()); setError(null); } catch (e) { setError(e); } finally { setLoading(false); }
  }, []);
  useEffect(() => { if (!initial) void load(); }, [initial, load]);
  const dismiss = async (id?: string) => {
    if (!id) return;
    const note = window.prompt('Dismiss this insight with a note (audit-logged):');
    if (note === null) return;
    try { await api.dismissInsight(id, note); toast.success('Insight dismissed'); setData((d: any) => ({ ...d, insights: d.insights.filter((i: any) => i.id !== id) })); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Dismiss failed'); }
  };
  const insights = compact ? (data?.insights ?? []).slice(0, 3) : (data?.insights ?? []);
  const severityStyle: Record<string, string> = {
    urgent: 'border-red-200 bg-red-50/70',
    review: 'border-amber-200 bg-amber-50/60',
    info: 'border-emerald-200 bg-emerald-50/60',
  };
  const formatEvidence = (evidence: any): string => {
    const ev = typeof evidence === 'string' ? (() => { try { return JSON.parse(evidence); } catch { return {}; } })() : (evidence ?? {});
    return Object.entries(ev).map(([key, value]: [string, any]) => {
      const label = key.replace(/([A-Z])/g, ' $1').toLowerCase();
      if (Array.isArray(value)) {
        if (value.length && typeof value[0] === 'object') {
          return `${label}: ${value.map((v: any) => v.name ?? v.memberId ?? v.groupId ?? '').filter(Boolean).join(', ')}`;
        }
        return `${label}: ${value.length} cited`;
      }
      if (value && typeof value === 'object') {
        return `${label}: ${Object.entries(value).map(([k, v]) => `${k} ${v}`).join(', ')}`;
      }
      return `${label}: ${value ?? '—'}`;
    }).join(' · ');
  };
  return <Card title="Artificial Intelligence insights" subtitle="Possible patterns for human review — not proof, no automatic punishment"
    action={<button className={btnSecondary} onClick={() => void load()}>Refresh</button>}>
    <ErrorBox error={error} />
    {loading ? <Loading text="Analysing attendance patterns…" /> : insights.length ? <div className="space-y-3">
      {insights.map((insight: any, i: number) => (
        <article key={insight.id ?? i} className={`rounded-xl border p-4 ${severityStyle[insight.severity] ?? severityStyle.info}`}>
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-700" /><h3 className="font-black">{insight.title}</h3>
            <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-black uppercase">{insight.severity}</span>
            <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-neutral-500">{insight.modelGenerated ? 'Model-worded summary' : 'Deterministic analysis'}</span>
          </div>
          <p className="mt-2 text-sm text-neutral-700">{insight.summary}</p>
          <p className="mt-2 text-xs text-neutral-500">Evidence: {formatEvidence(insight.evidence)}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link className={btnSecondary} to="/app/history?status=flagged"><Flag className="h-4 w-4" /> View flagged records</Link>
            {insight.id && <button className={btnSecondary} onClick={() => void dismiss(insight.id)}>Dismiss with note</button>}
          </div>
        </article>))}
    </div> : <Empty text="No insights yet — refresh after attendance is recorded." />}
    {data?.note && <p className="mt-3 text-xs text-neutral-500">{data.note}</p>}
  </Card>;
}

export function InsightsPage() {
  return <div className="space-y-5"><div><h1 className="text-3xl font-black">Insights</h1><p className="text-neutral-500">Evidence-cited attendance analysis and possible proxy patterns. Lecturer/manager decides every case.</p></div><InsightsPanel /></div>;
}

export function Structure() {
  const { organisation, user } = useAuth(); const institution = organisation?.type === 'institution';
  const [departments, setDepartments] = useState<any[]>([]); const [users, setUsers] = useState<any[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [dept, setDept] = useState({ name: '', kind: institution ? 'department' : 'unit' });
  const [staff, setStaff] = useState({ name: '', email: '', password: '', role: institution ? 'lecturer' : 'manager' });
  const load = useCallback(async () => {
    try {
      setDepartments((await api.departments()).departments);
      if (user?.role === 'admin') setUsers((await api.users()).users);
    } catch (e) { setError(e); }
  }, [user?.role]);
  useEffect(() => { void load(); }, [load]);
  return <div className="space-y-5">
    <div><h1 className="text-3xl font-black">{institution ? 'Departments & staff' : 'Units & staff'}</h1>
    <p className="text-neutral-500">Invite code for members: <strong className="font-mono">{organisation?.invite_code ?? '—'}</strong></p></div>
    <ErrorBox error={error} />
    <div className="grid gap-5 lg:grid-cols-2">
      <Card title={institution ? 'Departments' : 'Departments / units'}>
        <form className="mb-4 flex gap-2" onSubmit={async (e) => { e.preventDefault(); try { await api.createDepartment(dept); setDept({ ...dept, name: '' }); await load(); toast.success('Added'); } catch (err) { toast.error(err instanceof Error ? err.message : 'Failed'); } }}>
          <input required className={inputCls} value={dept.name} onChange={(e) => setDept({ ...dept, name: e.target.value })} placeholder={institution ? 'Computer Science' : 'Registry Unit'} />
          <select className="rounded-xl border border-neutral-300 px-2 text-sm" value={dept.kind} onChange={(e) => setDept({ ...dept, kind: e.target.value })}>
            <option value="department">Department</option><option value="unit">Unit</option><option value="branch">Branch</option><option value="faculty">Faculty</option>
          </select>
          <button className={btnPrimary}><Plus className="h-4 w-4" /></button>
        </form>
        {departments.length ? <div className="space-y-2">{departments.map((d) => (
          <div key={d.id} className="flex items-center justify-between rounded-xl border border-neutral-100 px-3 py-2">
            <span className="text-sm"><strong>{d.name}</strong> <span className="capitalize text-neutral-400">· {d.kind}</span></span>
            {user?.role === 'admin' && <button className={btnDanger} onClick={async () => { if (confirm(`Delete ${d.name}?`)) { await api.deleteDepartment(d.id); await load(); } }}><Trash2 className="h-4 w-4" /></button>}
          </div>))}</div> : <Empty text="No departments/units yet." />}
      </Card>
      <Card title="Staff accounts" subtitle="Admin, lecturers and managers sign in with email + password">
        {user?.role === 'admin' ? <>
          <form className="mb-4 space-y-3" onSubmit={async (e) => { e.preventDefault(); try { await api.createUser(staff); setStaff({ name: '', email: '', password: '', role: staff.role }); await load(); toast.success('Staff account created'); } catch (err) { toast.error(err instanceof Error ? err.message : 'Failed'); } }}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Full name"><input required className={inputCls} value={staff.name} onChange={(e) => setStaff({ ...staff, name: e.target.value })} /></Field>
              <Field label="Email"><input required type="email" className={inputCls} value={staff.email} onChange={(e) => setStaff({ ...staff, email: e.target.value })} /></Field>
              <Field label="Temporary password"><input required type="password" minLength={8} className={inputCls} value={staff.password} onChange={(e) => setStaff({ ...staff, password: e.target.value })} /></Field>
              <Field label="Role"><select className={inputCls} value={staff.role} onChange={(e) => setStaff({ ...staff, role: e.target.value })}>
                <option value="admin">Admin</option>{institution ? <option value="lecturer">Lecturer</option> : <option value="manager">Manager</option>}
              </select></Field>
            </div>
            <button className={btnPrimary}><Plus className="h-4 w-4" /> Create staff account</button>
          </form>
          <div className="space-y-2">{users.map((u) => (
            <div key={u.id} className="flex items-center justify-between rounded-xl border border-neutral-100 px-3 py-2">
              <span className="text-sm"><strong>{u.name}</strong><br /><span className="text-neutral-500">{u.email} · {u.role}</span></span>
              {u.id !== user.id && <button className={btnDanger} onClick={async () => { if (confirm(`Delete staff account ${u.name}?`)) { await api.deleteUser(u.id); await load(); } }}><Trash2 className="h-4 w-4" /></button>}
            </div>))}</div>
        </> : <Empty text="Only admins can manage staff accounts." />}
      </Card>
    </div>
  </div>;
}

function BulkCourseUpload({ departments, courses, users, isAdmin, reload }: {
  departments: { id: string; name: string }[]; courses: Course[];
  users: { email?: string; role: string }[]; isAdmin: boolean; reload: () => Promise<void>;
}) {
  const [departmentId, setDepartmentId] = useState('');
  const [newDepartment, setNewDepartment] = useState('');
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [parseError, setParseError] = useState('');
  const [unknownColumns, setUnknownColumns] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [report, setReport] = useState<any>(null);
  const department = departments.find((d) => d.id === departmentId);
  const lecturerEmails = useMemo(() => new Set(users
    .filter((u) => ['lecturer', 'admin'].includes(u.role) && u.email)
    .map((u) => u.email!.toLowerCase())), [users]);
  const preview = useMemo(() => rows.length ? validateCourseRows(rows, {
    existingCodes: existingCourseCodes(courses),
    lecturerEmails: lecturerEmails.size ? lecturerEmails : null,
    defaultDepartment: department?.name ?? '',
  }) : [], [rows, courses, lecturerEmails, department]);
  const ready = preview.filter((p) => p.status === 'ready').length;
  const duplicates = preview.filter((p) => p.status === 'duplicate').length;
  const invalid = preview.filter((p) => p.status === 'error').length;

  const downloadTemplate = () => {
    if (!department) return;
    const blob = new Blob([buildCourseTemplate(department.name)], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = courseTemplateFilename(department.name); a.click();
    URL.revokeObjectURL(url);
  };
  const readFile = async (file: File | undefined) => {
    if (!file) return;
    setReport(null); setFileName(file.name);
    const parsed = parseCourseCsv(await file.text());
    setParseError(parsed.error ?? '');
    setUnknownColumns(parsed.unknownColumns);
    setRows(parsed.error ? [] : parsed.rows.slice(0, MAX_BULK_COURSE_ROWS));
    if (parsed.rows.length > MAX_BULK_COURSE_ROWS) {
      setParseError(`File has ${parsed.rows.length} rows — only the first ${MAX_BULK_COURSE_ROWS} will be imported. Split the file and upload the rest after.`);
    }
  };
  const createDepartment = async () => {
    if (!newDepartment.trim()) return;
    try {
      const r = await api.createDepartment({ name: newDepartment.trim() });
      setNewDepartment(''); await reload(); setDepartmentId(r.id);
      toast.success('Department created');
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Failed'); }
  };
  const importRows = async () => {
    setImporting(true);
    try {
      const r = await api.bulkImportCourses({ departmentId: departmentId || undefined, rows });
      setReport(r);
      toast.success(`Imported ${r.created} course${r.created === 1 ? '' : 's'} (${r.skipped} skipped, ${r.failed} failed)`);
      setRows([]); setFileName('');
      await reload();
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Import failed'); }
    finally { setImporting(false); }
  };

  return <Card title="Bulk upload courses (CSV)">
    <div className="space-y-4">
      <p className="text-sm text-neutral-500">Load many courses at once: select the department, download the template, fill it in Excel or Google Sheets, then upload it back. Rows naming another department in the file are honoured, so one file can cover several departments. Courses whose code already exists are skipped, never overwritten.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Step 1 — Select department">
          <select className={inputCls} value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
            <option value="">Select department…</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
        <div className="flex items-end">
          <button type="button" className={btnSecondary} disabled={!department} onClick={downloadTemplate}>
            <Download className="h-4 w-4" /> Step 2 — Download CSV template{department ? ` for ${department.name}` : ''}
          </button>
        </div>
      </div>
      {!departments.length && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        No departments yet. {isAdmin ? 'Create the first department here, then download its template.' : 'Ask your institution admin to create departments first (Departments & staff page).'}
      </div>}
      {isAdmin && <div className="flex flex-wrap gap-2">
        <input className={`${inputCls} max-w-xs`} value={newDepartment} onChange={(e) => setNewDepartment(e.target.value)} placeholder="New department name" />
        <button type="button" className={btnSecondary} onClick={createDepartment}><Plus className="h-4 w-4" /> Create department</button>
      </div>}
      <div
        className="rounded-xl border-2 border-dashed border-neutral-200 p-4 text-center"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); void readFile(e.dataTransfer.files?.[0]); }}>
        <FileSpreadsheet className="mx-auto h-6 w-6 text-emerald-800" />
        <p className="mt-1 text-sm font-bold">Step 3 — Upload the filled CSV</p>
        <p className="text-xs text-neutral-500">Drag and drop the file here, or choose it. Delete the 2 example rows in the template before uploading. Required columns: course_code, course_title. Optional: credit_units, level (ND1/HND2/100 Level…), semester (First/Second), programme, session_year, lecturer_email.</p>
        <label className={`${btnSecondary} mt-3 cursor-pointer`}>
          <Upload className="h-4 w-4" /> Choose CSV file
          <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void readFile(e.target.files?.[0])} />
        </label>
        {fileName && <p className="mt-2 text-sm font-semibold">{fileName} — {rows.length} row{rows.length === 1 ? '' : 's'}</p>}
      </div>
      {parseError && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{parseError}</div>}
      {!!unknownColumns.length && <p className="text-xs text-amber-700">Ignored unknown column{unknownColumns.length === 1 ? '' : 's'}: {unknownColumns.join(', ')}</p>}
      {!!preview.length && <>
        <p className="text-sm font-bold">Preview: {ready} ready · {duplicates} duplicate (will skip) · {invalid} invalid (will fail)</p>
        <div className="max-h-80 overflow-auto rounded-xl border border-neutral-200">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead><tr className="border-b bg-neutral-50 text-xs uppercase text-neutral-400">
              <th className="px-3 py-2">Row</th><th>Code</th><th>Title</th><th>Units</th><th>Level</th><th>Semester</th><th>Department</th><th>Status</th>
            </tr></thead>
            <tbody>{preview.map((p, i) => {
              const r = rows[i];
              return <tr key={p.rowNumber} className="border-b border-neutral-100 align-top">
                <td className="px-3 py-2">{p.rowNumber}</td>
                <td className="font-mono font-bold">{r.course_code || '—'}</td>
                <td>{r.course_title || '—'}</td>
                <td>{r.credit_units || '—'}</td><td>{p.course?.level ?? r.level ?? '—'}</td>
                <td>{p.course?.semester ?? r.semester ?? '—'}</td>
                <td>{p.course?.department ?? r.department ?? department?.name ?? '—'}</td>
                <td className={p.status === 'ready' ? 'font-bold text-emerald-700' : p.status === 'duplicate' ? 'font-bold text-amber-700' : 'font-bold text-red-700'}>
                  {p.status === 'ready' ? 'Ready' : p.status === 'duplicate' ? 'Duplicate — skip' : 'Invalid'}
                  {!!p.errors.length && <span className="block text-xs font-normal text-neutral-500">{p.errors.join('; ')}</span>}
                </td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <button type="button" className={btnPrimary} disabled={!ready || importing || !department} onClick={importRows}>
          <Upload className="h-4 w-4" /> {importing ? 'Importing…' : `Step 4 — Import ${ready} course${ready === 1 ? '' : 's'}`}
        </button>
        {!department && <p className="text-xs text-amber-700">Select the department in Step 1 before importing.</p>}
      </>}
      {report && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm">
        <p className="font-black">Import finished: {report.created} created · {report.skipped} skipped · {report.failed} failed (of {report.total})</p>
        {!!report.results.filter((r: any) => r.status !== 'created').length &&
          <ul className="mt-1 list-disc pl-5">{report.results.filter((r: any) => r.status !== 'created').map((r: any) =>
            <li key={r.row}>Row {r.row} ({r.courseCode ?? 'no code'}): {r.status} — {r.reason}</li>)}</ul>}
      </div>}
    </div>
  </Card>;
}

export function Courses() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useAsync(async () => {
    const [courses, departments, users, sessions] = await Promise.all([
      api.courses(), api.departments(), api.users().catch(() => ({ users: [] })), api.sessions(),
    ]);
    return { courses: courses.courses, departments: departments.departments, users: users.users, sessions: sessions.sessions };
  }, []);
  const [form, setForm] = useState({ courseName: '', departmentName: '', programme: '', yearOfStudy: '', semester: '', sessionYear: '', lecturerId: '' });
  const [editing, setEditing] = useState<Course | null>(null);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      if (editing) await api.updateCourse(editing.id, form); else await api.createCourse(form);
      toast.success(editing ? 'Course updated' : 'Course created');
      setEditing(null); setForm({ courseName: '', departmentName: '', programme: '', yearOfStudy: '', semester: '', sessionYear: '', lecturerId: '' });
      await reload();
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Failed'); }
  };
  if (loading) return <Loading />;
  return <div className="space-y-5">
    <div><h1 className="text-3xl font-black">Courses</h1><p className="text-neutral-500">Students only sign attendance for courses they registered for.</p></div>
    <ErrorBox error={error} />
    <Card title={editing ? `Edit ${editing.course_name}` : 'Add course'}>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Course name/code"><input required className={inputCls} value={form.courseName} onChange={(e) => set('courseName', e.target.value)} placeholder="COM 321 Web Development" /></Field>
        <Field label="Department"><input className={inputCls} list="departments" value={form.departmentName} onChange={(e) => set('departmentName', e.target.value)} /><datalist id="departments">{data?.departments.map((d) => <option key={d.id} value={d.name} />)}</datalist></Field>
        <Field label="Lecturer"><select className={inputCls} value={form.lecturerId} onChange={(e) => set('lecturerId', e.target.value)}><option value="">Assign later / me</option>{data?.users.filter((u) => ['lecturer', 'admin'].includes(u.role)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        <Field label="Programme"><input className={inputCls} value={form.programme} onChange={(e) => set('programme', e.target.value)} /></Field>
        <Field label="Level"><input className={inputCls} value={form.yearOfStudy} onChange={(e) => set('yearOfStudy', e.target.value)} /></Field>
        <Field label="Semester"><select className={inputCls} value={form.semester} onChange={(e) => set('semester', e.target.value)}><option value="">Select</option><option>First</option><option>Second</option></select></Field>
        <Field label="Session year"><input className={inputCls} value={form.sessionYear} onChange={(e) => set('sessionYear', e.target.value)} placeholder="2026/2027" /></Field>
        <div className="flex items-end gap-2"><button className={btnPrimary}>{editing ? 'Save course' : 'Add course'}</button>{editing && <button type="button" className={btnSecondary} onClick={() => setEditing(null)}>Cancel</button>}</div>
      </form>
    </Card>
    <BulkCourseUpload departments={data?.departments ?? []} courses={data?.courses ?? []}
      users={data?.users ?? []} isAdmin={user?.role === 'admin'} reload={reload} />
    <Card title="All courses">
      {data?.courses.length ? <div className="grid gap-3 md:grid-cols-2">{data.courses.map((c) => {
        const live = data.sessions.find((s) => s.course_id === c.id && s.is_active);
        return <article key={c.id} className="rounded-xl border border-neutral-200 p-4">
          <div className="flex items-start justify-between gap-2"><div><h3 className="font-black">{c.course_name}</h3>
          <p className="text-sm text-neutral-500">{c.department_name ?? ''} {c.programme ?? ''} {c.year_of_study ?? ''} {c.semester ?? ''}{c.credit_units ? ` · ${c.credit_units} units` : ''}{c.source ? ` · ${c.source}` : ''}</p></div>
          {live && <span className="rounded-full bg-red-100 px-2 py-1 text-xs font-black text-red-700">LIVE</span>}</div>
          <div className="mt-3 flex flex-wrap gap-2">
            {live ? <Link className={btnPrimary} to={`/app/sessions/${live.id}`}>Open live session</Link>
              : <Link className={btnPrimary} to={`/app/sessions?course=${c.id}`}><Play className="h-4 w-4" /> Start session</Link>}
            <button className={btnSecondary} onClick={() => { setEditing(c); setForm({ courseName: c.course_name, departmentName: c.department_name ?? '', programme: c.programme ?? '', yearOfStudy: c.year_of_study ?? '', semester: c.semester ?? '', sessionYear: c.session_year ?? '', lecturerId: c.lecturer_id ?? '' }); }}>Edit</button>
            <button className={btnDanger} onClick={async () => { if (confirm(`Delete ${c.course_name}? Sessions/enrollments for it will be removed.`)) { await api.deleteCourse(c.id); await reload(); } }}><Trash2 className="h-4 w-4" /></button>
          </div>
        </article>;
      })}</div> : <Empty text="No courses yet. Add the first course above." />}
    </Card>
  </div>;
}

export function Teams() {
  const { data, error, loading, reload } = useAsync(async () => {
    const [teams, departments, users] = await Promise.all([api.teams(), api.departments(), api.users().catch(() => ({ users: [] }))]);
    return { teams: teams.teams, departments: departments.departments, users: users.users };
  }, []);
  const [form, setForm] = useState({ name: '', shiftStart: '08:00', shiftEnd: '16:00', graceMinutes: '10', managerId: '', latitude: '', longitude: '' });
  const [editing, setEditing] = useState<Team | null>(null);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = { ...form, graceMinutes: Number(form.graceMinutes), latitude: form.latitude ? Number(form.latitude) : undefined, longitude: form.longitude ? Number(form.longitude) : undefined, radiusM: 300 };
    try { if (editing) await api.updateTeam(editing.id, body); else await api.createTeam(body); toast.success(editing ? 'Team updated' : 'Team created'); setEditing(null); await reload(); }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Failed'); }
  };
  if (loading) return <Loading />;
  return <div className="space-y-5">
    <div><h1 className="text-3xl font-black">Teams & shifts</h1><p className="text-neutral-500">Clock-in is checked against shift start + grace minutes, inside 300 metres.</p></div>
    <ErrorBox error={error} />
    <Card title={editing ? `Edit ${editing.name}` : 'Add team / shift'}>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Team / unit name"><input required className={inputCls} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Registry Unit" /></Field>
        <Field label="Shift start"><input type="time" className={inputCls} value={form.shiftStart} onChange={(e) => set('shiftStart', e.target.value)} /></Field>
        <Field label="Shift end"><input type="time" className={inputCls} value={form.shiftEnd} onChange={(e) => set('shiftEnd', e.target.value)} /></Field>
        <Field label="Grace minutes"><input type="number" min="0" className={inputCls} value={form.graceMinutes} onChange={(e) => set('graceMinutes', e.target.value)} /></Field>
        <Field label="Manager"><select className={inputCls} value={form.managerId} onChange={(e) => set('managerId', e.target.value)}><option value="">Assign later / me</option>{data?.users.filter((u) => ['manager', 'admin'].includes(u.role)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        <div className="flex items-end"><button type="button" className={btnSecondary} onClick={async () => { try { const f = await getLocation(); setForm((x) => ({ ...x, latitude: String(f.latitude), longitude: String(f.longitude) })); toast.success('Workplace location captured'); } catch (err) { toast.error(err instanceof Error ? err.message : 'Location failed'); } }}><MapPin className="h-4 w-4" /> Use workplace location</button></div>
        <div className="flex items-end gap-2"><button className={btnPrimary}>{editing ? 'Save team' : 'Add team'}</button>{editing && <button type="button" className={btnSecondary} onClick={() => setEditing(null)}>Cancel</button>}</div>
      </form>
    </Card>
    <Card title="All teams">
      {data?.teams.length ? <div className="grid gap-3 md:grid-cols-2">{data.teams.map((t) => (
        <article key={t.id} className="rounded-xl border border-neutral-200 p-4">
          <h3 className="font-black">{t.name}</h3>
          <p className="text-sm text-neutral-500">Shift {t.shift_start ?? '—'}–{t.shift_end ?? '—'} · grace {t.grace_minutes ?? 10} min · radius {t.radius_m ?? 300} m{t.latitude == null ? ' · location not set' : ''}</p>
          <div className="mt-3 flex gap-2">
            <Link className={btnPrimary} to="/app/board">Live board</Link>
            <button className={btnSecondary} onClick={() => { setEditing(t); setForm({ name: t.name, shiftStart: t.shift_start ?? '08:00', shiftEnd: t.shift_end ?? '16:00', graceMinutes: String(t.grace_minutes ?? 10), managerId: t.manager_id ?? '', latitude: t.latitude == null ? '' : String(t.latitude), longitude: t.longitude == null ? '' : String(t.longitude) }); }}>Edit</button>
            <button className={btnDanger} onClick={async () => { if (confirm(`Delete ${t.name}?`)) { await api.deleteTeam(t.id); await reload(); } }}><Trash2 className="h-4 w-4" /></button>
          </div>
        </article>))}</div> : <Empty text="No teams yet. Add the first team/shift above." />}
    </Card>
  </div>;
}

export function Members() {
  const institution = isInstitution(); const { user } = useAuth();
  const [search, setSearch] = useState('');
  const { data, error, loading, reload } = useAsync(async () => {
    const [members, courses, teams, enrollments, teamMembers] = await Promise.all([
      api.members(), api.courses(), api.teams(), api.enrollments(), api.teamMembers(),
    ]);
    return { members: members.members, courses: courses.courses, teams: teams.teams, enrollments: enrollments.enrollments, teamMembers: teamMembers.teamMembers };
  }, []);
  const [form, setForm] = useState({ name: '', externalId: '', departmentName: '', programme: '', yearOfStudy: '', sessionYear: '', semester: '' });
  const [courseIds, setCourseIds] = useState<string[]>([]); const [teamIds, setTeamIds] = useState<string[]>([]);
  const [editing, setEditing] = useState<Member | null>(null);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const startEdit = (m: Member) => {
    setEditing(m);
    setForm({ name: m.name, externalId: m.external_id, departmentName: m.department_name ?? '', programme: m.programme ?? '', yearOfStudy: m.year_of_study ?? '', sessionYear: m.session_year ?? '', semester: m.semester ?? '' });
    setCourseIds(data?.enrollments.filter((e) => e.member_id === m.id).map((e) => e.course_id) ?? []);
    setTeamIds(data?.teamMembers.filter((t) => t.member_id === m.id).map((t) => t.team_id) ?? []);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      if (editing) await api.updateMember(editing.id, { ...form, courseIds, teamIds });
      else await api.createMember({ ...form, courseIds, teamId: teamIds[0] });
      toast.success(editing ? 'Member updated' : 'Member added');
      setEditing(null); setCourseIds([]); setTeamIds([]);
      setForm({ name: '', externalId: '', departmentName: '', programme: '', yearOfStudy: '', sessionYear: '', semester: '' });
      await reload();
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Failed'); }
  };
  const filtered = (data?.members ?? []).filter((m) => `${m.name} ${m.external_id} ${m.department_name ?? ''}`.toLowerCase().includes(search.toLowerCase()));
  if (loading) return <Loading />;
  return <div className="space-y-5">
    <div><h1 className="text-3xl font-black">{memberWord(institution)}</h1><p className="text-neutral-500">{institution ? 'Registered students and their course enrollment.' : 'Employees and their team/shift assignment.'}</p></div>
    <ErrorBox error={error} />
    <Card title={editing ? `Edit ${editing.name}` : `Add ${memberSingular(institution).toLowerCase()}`}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Full name"><input required className={inputCls} value={form.name} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label={institution ? 'Matric number' : 'Staff ID'}><input required disabled={!!editing} className={inputCls} value={form.externalId} onChange={(e) => set('externalId', e.target.value)} /></Field>
          <Field label={institution ? 'Department' : 'Department / unit'}><input className={inputCls} value={form.departmentName} onChange={(e) => set('departmentName', e.target.value)} /></Field>
          {institution && <><Field label="Programme"><input className={inputCls} value={form.programme} onChange={(e) => set('programme', e.target.value)} /></Field>
          <Field label="Level"><input className={inputCls} value={form.yearOfStudy} onChange={(e) => set('yearOfStudy', e.target.value)} /></Field>
          <Field label="Session / semester"><input className={inputCls} value={form.sessionYear} onChange={(e) => set('sessionYear', e.target.value)} placeholder="2026/2027" /></Field></>}
        </div>
        {institution ? <div><p className="mb-2 text-xs font-bold uppercase tracking-wide text-neutral-500">Registered courses</p>
          <div className="flex flex-wrap gap-2">{data?.courses.map((c) => (
            <label key={c.id} className={`cursor-pointer rounded-full border px-3 py-1.5 text-sm font-semibold ${courseIds.includes(c.id) ? 'border-emerald-700 bg-emerald-50' : 'border-neutral-200'}`}>
              <input className="mr-1" type="checkbox" checked={courseIds.includes(c.id)} onChange={(e) => setCourseIds((ids) => e.target.checked ? [...ids, c.id] : ids.filter((id) => id !== c.id))} />{c.course_name}
            </label>))}</div></div>
        : <div><p className="mb-2 text-xs font-bold uppercase tracking-wide text-neutral-500">Teams / shifts</p>
          <div className="flex flex-wrap gap-2">{data?.teams.map((t) => (
            <label key={t.id} className={`cursor-pointer rounded-full border px-3 py-1.5 text-sm font-semibold ${teamIds.includes(t.id) ? 'border-emerald-700 bg-emerald-50' : 'border-neutral-200'}`}>
              <input className="mr-1" type="checkbox" checked={teamIds.includes(t.id)} onChange={(e) => setTeamIds((ids) => e.target.checked ? [...ids, t.id] : ids.filter((id) => id !== t.id))} />{t.name}
            </label>))}</div></div>}
        <div className="flex gap-2"><button className={btnPrimary}>{editing ? 'Save changes' : `Add ${memberSingular(institution).toLowerCase()}`}</button>
        {editing && <button type="button" className={btnSecondary} onClick={() => setEditing(null)}>Cancel</button>}</div>
      </form>
    </Card>
    <Card title={`All ${memberWord(institution).toLowerCase()} (${filtered.length})`} action={<input className={`${inputCls} max-w-xs`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name / ID / department" />}>
      {filtered.length ? <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm">
        <thead><tr className="border-b text-xs uppercase text-neutral-400"><th className="py-2">Name</th><th>{institution ? 'Matric' : 'Staff ID'}</th><th>Department</th><th>{institution ? 'Courses' : 'Teams'}</th><th>Passkey</th><th></th></tr></thead>
        <tbody>{filtered.map((m) => <tr key={m.id} className="border-b border-neutral-100">
          <td className="py-2.5 font-bold">{m.name}</td><td className="font-mono">{m.external_id}</td>
          <td>{m.department_name ?? '—'}{institution && (m.programme || m.institution_name) && <span className="block text-xs text-neutral-500">{[m.programme, m.year_of_study, m.session_year, m.institution_name].filter(Boolean).join(' · ')}</span>}</td>
          <td>{institution ? data?.enrollments.filter((e) => e.member_id === m.id).map((e) => e.course_name).join(', ') || '—'
            : data?.teamMembers.filter((t) => t.member_id === m.id).map((t) => t.team_name).join(', ') || '—'}</td>
          <td>{m.passkey_enrolled ? <span className="font-bold text-emerald-700">Enrolled</span> : <span className="text-amber-700">Not yet</span>}</td>
          <td><div className="flex justify-end gap-1"><button className={btnSecondary} onClick={() => startEdit(m)}>Edit</button>
          {user?.role === 'admin' && <button className={btnDanger} onClick={async () => { if (confirm(`Delete ${m.name}? Attendance history will be removed.`)) { await api.deleteMember(m.id); await reload(); } }}><Trash2 className="h-4 w-4" /></button>}</div></td>
        </tr>)}</tbody></table></div> : <Empty text={`No ${memberWord(institution).toLowerCase()} found.`} />}
    </Card>
  </div>;
}

export function Sessions() {
  const [params] = useSearchParams(); const navigate = useNavigate();
  const { data, error, loading, reload } = useAsync(async () => {
    const [courses, sessions] = await Promise.all([api.courses(), api.sessions()]);
    return { courses: courses.courses, sessions: sessions.sessions };
  }, []);
  const [courseId, setCourseId] = useState(params.get('course') ?? '');
  const [title, setTitle] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { if (!courseId && data?.courses[0]) setCourseId(params.get('course') ?? data.courses[0].id); }, [data, courseId, params]);
  const start = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const fix = await getLocation();
      const r = await api.startSession({ courseId, title: title || undefined, latitude: fix.latitude, longitude: fix.longitude, locationAccuracy: fix.gpsAccuracyM, radiusM: 300 });
      toast.success('Session live — rotating code started');
      navigate(`/app/sessions/${r.id}`);
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Could not start session'); }
    finally { setBusy(false); }
  };
  if (loading) return <Loading />;
  return <div className="space-y-5">
    <div><h1 className="text-3xl font-black">Course sessions</h1><p className="text-neutral-500">Start from the lecture venue. Your location anchors the 300-metre geofence.</p></div>
    <ErrorBox error={error} />
    <Card title="Start a session">
      {data?.courses.length ? <form onSubmit={start} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <Field label="Course"><select required className={inputCls} value={courseId} onChange={(e) => setCourseId(e.target.value)}>{data.courses.map((c) => <option key={c.id} value={c.id}>{c.course_name}</option>)}</select></Field>
        <Field label="Session title (optional)"><input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Week 6 lecture" /></Field>
        <button className={btnPrimary} disabled={busy}><MapPin className="h-4 w-4" />{busy ? 'Starting…' : 'Use my location & start'}</button>
      </form> : <Empty text="Create a course first, then start its session here." />}
    </Card>
    <Card title="Sessions">
      {data?.sessions.length ? <div className="space-y-2">{data.sessions.map((s) => (
        <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-100 px-4 py-3">
          <div><p className="font-black">{s.title || s.course_name} {s.is_active ? <span className="ml-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-black text-red-700">LIVE</span> : null}</p>
          <p className="text-sm text-neutral-500">{s.course_name} · {fmtDateTime(s.start_time)} · {s.verified_count ?? 0} verified · {s.flagged_count ?? 0} flagged · {s.blocked_count ?? 0} blocked · {s.enrolled_count ?? 0} enrolled</p></div>
          <div className="flex gap-2"><Link className={btnPrimary} to={`/app/sessions/${s.id}`}>{s.is_active ? 'Open live board' : 'View report'}</Link>
          {s.is_active ? <button className={btnSecondary} onClick={async () => { await api.endSession(s.id); await reload(); }}>End</button> : null}</div>
        </div>))}</div> : <Empty text="No sessions yet." />}
    </Card>
  </div>;
}

function FlagActions({ record, onDone }: { record: AttendanceRecord; onDone: () => Promise<void> }) {
  if (record.status !== 'flagged') return null;
  const review = async (decision: 'accept' | 'reject') => {
    const note = window.prompt(decision === 'accept' ? 'Accept this flagged sign-in? Add a note:' : 'Reject this flagged sign-in? Add a note:');
    if (note === null) return;
    try { await api.reviewAttendance(record.id, decision, note); toast.success(decision === 'accept' ? 'Accepted as verified' : 'Rejected'); await onDone(); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Review failed'); }
  };
  return <span className="inline-flex gap-1"><button className={btnSecondary} onClick={() => void review('accept')}>Accept</button><button className={btnDanger} onClick={() => void review('reject')}>Reject</button></span>;
}

export function SessionLive() {
  const { sessionId = '' } = useParams(); const { organisation } = useAuth();
  const [data, setData] = useState<any>(null); const [code, setCode] = useState(''); const [rotates, setRotates] = useState(30);
  const [error, setError] = useState<unknown>(null);
  const [manualMember, setManualMember] = useState(''); const [manualReason, setManualReason] = useState('');
  const load = useCallback(async () => {
    try {
      const [detail, codeRes] = await Promise.all([
        api.session(sessionId),
        api.sessionCode(sessionId).catch(() => ({ code: '', rotatesInSeconds: 30 })),
      ]);
      setData(detail); setCode(codeRes.code); setRotates(codeRes.rotatesInSeconds); setError(null);
    } catch (e) { setError(e); }
  }, [sessionId]);
  usePolling(load, 4000, [load]);
  useEffect(() => { const t = setInterval(() => setRotates((r) => Math.max(r - 1, 0)), 1000); return () => clearInterval(t); }, []);
  if (!data && !error) return <Loading text="Loading live session…" />;
  const session: SessionRecord | undefined = data?.session;
  const attendance: AttendanceRecord[] = data?.attendance ?? [];
  const enrolled: Member[] = data?.enrolled ?? [];
  const latestByMember = new Map<string, AttendanceRecord>();
  attendance.forEach((a) => { if (!latestByMember.has(a.member_id) || a.status !== 'blocked') latestByMember.set(a.member_id, a); });
  const counts = {
    verified: attendance.filter((a) => ['verified', 'present'].includes(a.status)).length,
    flagged: attendance.filter((a) => a.status === 'flagged').length,
    blocked: attendance.filter((a) => a.status === 'blocked').length,
    manual: attendance.filter((a) => a.status === 'manual').length,
  };
  const absent = enrolled.filter((m) => !latestByMember.has(m.id));
  const qrValue = `${window.location.origin}/check-in?session=${sessionId}&code=${code}&invite=${organisation?.invite_code ?? ''}`;
  const manual = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.manualAttendance({ sessionId, memberId: manualMember, reason: manualReason });
      toast.success('Manual sign-in recorded (flagged/manual with reason)');
      setManualMember(''); setManualReason(''); await load();
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Manual sign-in failed'); }
  };
  return <div className="space-y-5">
    <ErrorBox error={error} />
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-black uppercase tracking-widest text-emerald-800">{session?.is_active ? 'Live session · updates every 4 seconds' : 'Ended session report'}</p>
      <h1 className="text-3xl font-black">{session?.title || session?.course_name}</h1>
      <p className="text-neutral-500">{session?.course_name} · started {fmtDateTime(session?.start_time)} · radius {session?.radius_m ?? 300} m</p></div>
      {session?.is_active ? <button className={btnDanger} onClick={async () => { if (confirm('End this session?')) { await api.endSession(sessionId); await load(); } }}><Square className="h-4 w-4" /> End session</button> : null}
    </div>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <Stat label="Verified" value={counts.verified} /><Stat label="Flagged" value={counts.flagged} />
      <Stat label="Blocked" value={counts.blocked} /><Stat label="Manual" value={counts.manual} />
      <Stat label="Absent" value={absent.length} hint={`${enrolled.length} enrolled`} />
    </div>
    <div className="grid gap-5 lg:grid-cols-[360px_1fr]">
      {session?.is_active ? <Card title="Rotating session QR" subtitle={`New code in ${rotates}s · photographed QR dies within 60s`}>
        <div className="flex flex-col items-center gap-3">
          <div className="rounded-2xl border bg-white p-3"><QRCodeSVG value={qrValue} size={240} /></div>
          <p className="font-mono text-4xl font-black tracking-[0.35em]">{code}</p>
          <p className="break-all text-center text-xs text-neutral-400">Session ID: {sessionId}</p>
        </div>
      </Card> : <Card title="Session closed"><p className="text-sm text-neutral-500">Ended {fmtDateTime(session?.end_time)}. Attendance below is the final record; flagged items can still be reviewed.</p></Card>}
      <div className="space-y-5">
        <Card title="Live sign-ins" subtitle="Flagged attempts need your decision">
          {attendance.length ? <div className="space-y-2">{[...attendance].reverse().map((a) => (
            <div key={a.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-neutral-100 px-3 py-2">
              <div><p className="text-sm"><strong>{a.member_name}</strong> <span className="text-neutral-400">{a.external_id}</span></p>
              <p className="text-xs text-neutral-500">{fmtDateTime(a.timestamp)}{a.distance_m != null ? ` · ${Math.round(a.distance_m)} m` : ''} · risk {a.risk_score ?? 0}</p>
              <Reasons reasons={a.reasons} />{a.override_reason && <p className="text-xs text-neutral-500">Reason: {a.override_reason}</p>}</div>
              <div className="flex items-center gap-2"><StatusBadge status={a.status} /><FlagActions record={a} onDone={load} /></div>
            </div>))}</div> : <Empty text="No sign-ins yet. Students scan the QR or enter the code." />}
        </Card>
        <Card title="Manual / personal-QR sign-in" subtitle="Confirm you physically saw the student. Recorded manual/flagged with reason — never silently verified.">
          <form onSubmit={manual} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <Field label="Student"><select required className={inputCls} value={manualMember} onChange={(e) => setManualMember(e.target.value)}>
              <option value="">Select enrolled student</option>{enrolled.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.external_id}</option>)}
            </select></Field>
            <Field label="Reason (required)"><input required className={inputCls} value={manualReason} onChange={(e) => setManualReason(e.target.value)} placeholder="No phone; ID card checked in hall" /></Field>
            <button className={btnPrimary}><ScanLine className="h-4 w-4" /> Record</button>
          </form>
        </Card>
        <Card title={`Absent (${absent.length})`}>
          {absent.length ? <p className="text-sm text-neutral-600">{absent.map((m) => `${m.name} (${m.external_id})`).join(', ')}</p> : <Empty text="Every enrolled student has a sign-in attempt." />}
        </Card>
      </div>
    </div>
  </div>;
}

export function CompanyBoard() {
  const [members, setMembers] = useState<Member[]>([]); const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [teams, setTeams] = useState<Team[]>([]); const [error, setError] = useState<unknown>(null);
  const load = useCallback(async () => {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const [m, a, t] = await Promise.all([api.members(), api.attendance({ from: today, to: today }), api.teams()]);
      setMembers(m.members); setAttendance(a.attendance); setTeams(t.teams); setError(null);
    } catch (e) { setError(e); }
  }, []);
  usePolling(load, 4000, [load]);
  const clockIns = attendance.filter((a) => a.kind === 'clock_in');
  const byMember = new Map<string, AttendanceRecord>();
  [...clockIns].reverse().forEach((a) => byMember.set(a.member_id, a));
  const present = members.filter((m) => ['present', 'verified', 'manual'].includes(byMember.get(m.id)?.status ?? ''));
  const late = members.filter((m) => byMember.get(m.id)?.status === 'late');
  const flagged = attendance.filter((a) => a.status === 'flagged');
  const absent = members.filter((m) => !byMember.has(m.id));
  const list = (title: string, rows: Member[]) => <Card title={`${title} (${rows.length})`}>
    {rows.length ? <div className="space-y-2">{rows.map((m) => { const a = byMember.get(m.id); return (
      <div key={m.id} className="flex items-center justify-between rounded-xl border border-neutral-100 px-3 py-2">
        <span className="text-sm"><strong>{m.name}</strong> <span className="text-neutral-400">{m.external_id}</span>{a && <><br /><span className="text-xs text-neutral-500">{a.team_name ?? ''} · {fmtDateTime(a.timestamp)}</span></>}</span>
        {a ? <StatusBadge status={a.status} /> : <StatusBadge status="absent" />}
      </div>); })}</div> : <Empty text="Nobody here right now." />}
  </Card>;
  return <div className="space-y-5">
    <div><h1 className="text-3xl font-black">Live board</h1><p className="text-neutral-500">Today · updates every 4 seconds · {teams.length} teams/shifts</p></div>
    <ErrorBox error={error} />
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label="Present" value={present.length} /><Stat label="Late" value={late.length} />
      <Stat label="Absent / not in" value={absent.length} /><Stat label="Flagged" value={flagged.length} />
    </div>
    <div className="grid gap-5 lg:grid-cols-3">{list('Present', present)}{list('Late', late)}{list('Absent / not clocked in', absent)}</div>
    <Card title="Flagged clock events" subtitle="Review with evidence; accept or reject with a note">
      {flagged.length ? <div className="space-y-2">{flagged.map((a) => (
        <div key={a.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-amber-100 bg-amber-50/50 px-3 py-2">
          <div><p className="text-sm"><strong>{a.member_name}</strong> · {a.kind.replace('_', ' ')} · {fmtDateTime(a.timestamp)}</p><Reasons reasons={a.reasons} /></div>
          <FlagActions record={a} onDone={load} />
        </div>))}</div> : <Empty text="No flagged clock events today." />}
    </Card>
  </div>;
}

export function History() {
  const institution = isInstitution(); const [params] = useSearchParams();
  const [filters, setFilters] = useState({ status: params.get('status') ?? '', kind: '', from: '', to: '', search: '' });
  const { data, error, loading, reload } = useAsync(() => api.attendance(filters), [filters.status, filters.kind, filters.from, filters.to]);
  const rows = (data?.attendance ?? []).filter((a) => `${a.member_name} ${a.external_id}`.toLowerCase().includes(filters.search.toLowerCase()));
  const set = (k: string, v: string) => setFilters((f) => ({ ...f, [k]: v }));
  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-3xl font-black">Attendance history</h1><p className="text-neutral-500">Every attempt, including blocked evidence rows.</p></div>
      <a className={btnPrimary} href={api.attendanceCsvUrl}><Download className="h-4 w-4" /> Export CSV</a>
    </div>
    <ErrorBox error={error} />
    <Card>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Search"><input className={inputCls} value={filters.search} onChange={(e) => set('search', e.target.value)} placeholder="Name / ID" /></Field>
        <Field label="Status"><select className={inputCls} value={filters.status} onChange={(e) => set('status', e.target.value)}>
          <option value="">All</option><option>verified</option><option>present</option><option>late</option><option>flagged</option><option>blocked</option><option>manual</option></select></Field>
        <Field label="Kind"><select className={inputCls} value={filters.kind} onChange={(e) => set('kind', e.target.value)}>
          <option value="">All</option>{institution ? <option value="session">Session</option> : <><option value="clock_in">Clock in</option><option value="clock_out">Clock out</option></>}</select></Field>
        <Field label="From"><input type="date" className={inputCls} value={filters.from} onChange={(e) => set('from', e.target.value)} /></Field>
        <Field label="To"><input type="date" className={inputCls} value={filters.to} onChange={(e) => set('to', e.target.value)} /></Field>
      </div>
    </Card>
    <Card title={`Records (${rows.length})`}>
      {loading ? <Loading /> : rows.length ? <div className="overflow-x-auto"><table className="w-full min-w-[860px] text-left text-sm">
        <thead><tr className="border-b text-xs uppercase text-neutral-400"><th className="py-2">Member</th><th>When</th><th>{institution ? 'Course' : 'Team'}</th><th>Kind</th><th>Status</th><th>Distance</th><th>Risk</th><th></th></tr></thead>
        <tbody>{rows.map((a) => <tr key={a.id} className="border-b border-neutral-100 align-top">
          <td className="py-2.5"><strong>{a.member_name}</strong><br /><span className="font-mono text-xs text-neutral-400">{a.external_id}</span><Reasons reasons={a.reasons} /></td>
          <td>{fmtDateTime(a.timestamp)}</td><td>{a.course_name ?? a.team_name ?? '—'}</td><td className="capitalize">{a.kind.replace('_', ' ')}</td>
          <td><StatusBadge status={a.status} /></td><td>{a.distance_m == null ? '—' : `${Math.round(a.distance_m)} m`}</td><td>{a.risk_score ?? 0}</td>
          <td><FlagActions record={a} onDone={reload} /></td>
        </tr>)}</tbody></table></div> : <Empty text="No records match these filters." />}
    </Card>
  </div>;
}

export function Reports() {
  const institution = isInstitution();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const course = useAsync(() => institution ? api.courseAttendance() : Promise.resolve({ courseAttendance: [] }), [institution]);
  const monthly = useAsync(() => institution ? Promise.resolve({ month, summary: [] }) : api.monthly(month), [institution, month]);
  if (institution) {
    const rows = course.data?.courseAttendance ?? [];
    return <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-3xl font-black">Course attendance</h1><p className="text-neutral-500">Attendance percentage per student per registered course. Below 75% is highlighted for eligibility review.</p></div>
        <a className={btnPrimary} href={api.attendanceCsvUrl}><Download className="h-4 w-4" /> Export attendance CSV</a>
      </div>
      <ErrorBox error={course.error} />
      <Card>{course.loading ? <Loading /> : rows.length ? <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm">
        <thead><tr className="border-b text-xs uppercase text-neutral-400"><th className="py-2">Course</th><th>Student</th><th>Matric</th><th>Attended</th><th>Sessions</th><th>Percentage</th></tr></thead>
        <tbody>{rows.map((r: any, i: number) => { const pct = r.total_sessions ? Math.round((r.attended_sessions / r.total_sessions) * 100) : 0; return (
          <tr key={i} className="border-b border-neutral-100"><td className="py-2.5 font-bold">{r.course_name}</td><td>{r.name}</td><td className="font-mono">{r.external_id}</td>
          <td>{r.attended_sessions}</td><td>{r.total_sessions}</td>
          <td><span className={`rounded-full px-2 py-1 text-xs font-black ${pct >= 75 ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>{pct}%</span></td></tr>); })}</tbody>
      </table></div> : <Empty text="No enrollments yet. Add courses and register students to see percentages." />}</Card>
      <InsightsPanel compact />
    </div>;
  }
  const rows = monthly.data?.summary ?? [];
  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-3xl font-black">Monthly payroll summary</h1><p className="text-neutral-500">Present, late and flagged days per employee for the selected month.</p></div>
      <div className="flex gap-2"><input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} />
      <a className={btnPrimary} href={api.monthlyCsvUrl(month)}><Download className="h-4 w-4" /> Export CSV</a></div>
    </div>
    <ErrorBox error={monthly.error} />
    <Card>{monthly.loading ? <Loading /> : rows.length ? <div className="overflow-x-auto"><table className="w-full min-w-[820px] text-left text-sm">
      <thead><tr className="border-b text-xs uppercase text-neutral-400"><th className="py-2">Employee</th><th>Staff ID</th><th>Unit</th><th>Present</th><th>Late</th><th>Flagged</th><th>Clock-outs</th><th>First in</th><th>Last out</th></tr></thead>
      <tbody>{rows.map((r: any) => <tr key={r.member_id} className="border-b border-neutral-100">
        <td className="py-2.5 font-bold">{r.name}</td><td className="font-mono">{r.external_id}</td><td>{r.department_name ?? '—'}</td>
        <td>{r.present_days ?? 0}</td><td>{r.late_days ?? 0}</td><td>{r.flagged_days ?? 0}</td><td>{r.clock_outs ?? 0}</td>
        <td>{fmtDateTime(r.first_clock_in)}</td><td>{fmtDateTime(r.last_clock_out)}</td></tr>)}</tbody>
    </table></div> : <Empty text="No employees yet." />}</Card>
    <InsightsPanel compact />
  </div>;
}

const AUDIT_LABELS: Record<string, string> = {
  'organisation.created': 'Organisation created',
  'organisation.profile_linked': 'Institution profile linked',
  'auth.login': 'Staff signed in',
  'auth.login_failed': 'Failed sign-in attempt',
  'auth.logout': 'Staff signed out',
  'department.created': 'Department / unit created',
  'department.deleted': 'Department / unit deleted',
  'course.created': 'Course created',
  'course.bulk_imported': 'Bulk course upload (CSV)',
  'course.updated': 'Course updated',
  'course.deleted': 'Course deleted',
  'team.created': 'Team / shift created',
  'team.updated': 'Team / shift updated',
  'team.deleted': 'Team / shift deleted',
  'member.created': 'Member registered',
  'member.updated': 'Member updated',
  'member.deleted': 'Member deleted',
  'member.passkey_enrolled': 'Passkey enrolled',
  'enrollment.added': 'Course enrollment added',
  'team_member.added': 'Team assignment added',
  'session.started': 'Session started',
  'session.ended': 'Session ended',
  'attendance.checkin': 'Student check-in',
  'attendance.clock': 'Staff clock-in / out',
  'attendance.manual': 'Manual sign-in',
  'attendance.review': 'Attendance reviewed',
  'user.created': 'Staff account created',
  'user.deleted': 'Staff account deleted',
  'insight.dismissed': 'Insight dismissed',
  'report.generated': 'Report generated',
  'report.exported': 'Report exported (CSV)',
};
const auditLabel = (action: string) =>
  AUDIT_LABELS[action] ?? action.replace(/[._]/g, ' ').replace(/^./, (c) => c.toUpperCase());
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function auditDetails(raw: unknown): string {
  let details: any = raw;
  if (typeof raw === 'string') { try { details = JSON.parse(raw); } catch { return raw; } }
  if (!details || typeof details !== 'object') return '';
  const parts: string[] = [];
  for (const [key, value] of Object.entries(details)) {
    if (value === null || value === undefined || value === '') continue;
    const label = key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
    if (Array.isArray(value)) { if (value.length) parts.push(`${label}: ${value.join(', ')}`); continue; }
    if (typeof value === 'boolean') { parts.push(`${label}: ${value ? 'yes' : 'no'}`); continue; }
    if (typeof value === 'string' && UUID_RE.test(value)) continue; // names are shown instead of raw IDs
    parts.push(`${label}: ${value}`);
  }
  return parts.join(' · ');
}

export function Audit() {
  const [entries, setEntries] = useState<any[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.audit({ action: category || undefined, q: search.trim() || undefined, limit: '200' });
      setEntries(data.audit); setError(null);
    } catch (e) { setError(e); } finally { setLoading(false); }
  }, [category, search]);
  useEffect(() => { void load(); }, [load]);
  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-3xl font-black">Audit log</h1>
      <p className="text-neutral-500">Read-only record of who did what: sign-ins, registrations, sessions, attendance decisions, changes, exports and dismissals.</p></div>
      <button className={btnSecondary} onClick={() => void load()}>Refresh</button>
    </div>
    <div className="flex flex-wrap gap-2">
      <select className={inputCls + ' max-w-xs'} value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter by action type">
        <option value="">All action types</option>
        <option value="auth.">Sign-ins</option>
        <option value="organisation.">Organisation</option>
        <option value="member.">Members</option>
        <option value="session.">Sessions</option>
        <option value="attendance.">Attendance</option>
        <option value="course.">Courses</option>
        <option value="team">Teams</option>
        <option value="department.">Departments / units</option>
        <option value="user.">Staff accounts</option>
        <option value="enrollment.">Enrollments</option>
        <option value="report.">Reports & exports</option>
        <option value="insight.">Insights</option>
      </select>
      <input className={inputCls + ' max-w-xs'} value={search} onChange={(e) => setSearch(e.target.value)}
        placeholder="Search name, action, details…" aria-label="Search audit log" />
    </div>
    <ErrorBox error={error} />
    <Card>{loading ? <Loading text="Loading audit log…" /> : entries.length ? <div className="space-y-2">{entries.map((a: any) => (
      <div key={a.id} className="rounded-xl border border-neutral-100 px-3 py-2.5 text-sm">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <strong>{auditLabel(a.action)}</strong>
          <span className="text-xs text-neutral-400">{fmtDateTime(a.created_at)}</span>
        </div>
        <p className="text-xs text-neutral-500">
          By <strong className="text-neutral-700">{a.actor_name ?? 'System / member'}</strong>
          {a.actor_role ? ` (${a.actor_role})` : ''} · {String(a.entity_type ?? '').replace(/_/g, ' ')}
        </p>
        {auditDetails(a.details) && <p className="mt-1 break-words text-xs text-neutral-500">{auditDetails(a.details)}</p>}
      </div>))}</div> : <Empty text={category || search
        ? 'No audit entries match this filter. Clear the filter or search to see everything.'
        : 'No audit entries yet. Sign-ins, registrations, sessions, attendance decisions, record changes, exports and insight dismissals will be recorded here automatically.'} />}</Card>
  </div>;
}

export const staffNav = (institution: boolean) => [
  { to: '/app', label: 'Dashboard', icon: LayoutDashboard, end: true },
  institution
    ? { to: '/app/courses', label: 'Courses', icon: GraduationCap }
    : { to: '/app/teams', label: 'Teams & shifts', icon: CalendarClock },
  { to: '/app/members', label: memberWord(institution), icon: Users },
  institution
    ? { to: '/app/sessions', label: 'Sessions', icon: Play }
    : { to: '/app/board', label: 'Live board', icon: ClipboardList },
  { to: '/app/history', label: 'History', icon: ClipboardList },
  { to: '/app/reports', label: institution ? 'Course reports' : 'Payroll summary', icon: Download },
  { to: '/app/insights', label: 'Insights', icon: Sparkles },
  { to: '/app/structure', label: institution ? 'Departments & staff' : 'Units & staff', icon: Building2 },
  { to: '/app/audit', label: 'Audit log', icon: ShieldIcon },
];
function ShieldIcon(props: any) { return <ClipboardList {...props} />; }
