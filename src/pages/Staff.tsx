import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { toast } from 'sonner';
import {
  BarChart3, BookOpen, Building2, CalendarClock, Camera, ClipboardList, Download, FileSpreadsheet, Flag, GraduationCap, IdCard, LayoutDashboard,
  MapPin, Pencil, Play, Plus, Printer, ScanLine, Settings as SettingsIcon, ShieldCheck, Sparkles, Square, Trash2, Upload, Users, X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { loadInstitutionIndex, loadCurriculum, curriculumCourses, levelsForProgramme, findInstitutionByProfileCode, profileCodeOf, searchInstitutions } from '@/lib/institutions';
import {
  parseCourseCsv, validateCourseRows, existingCourseCodes,
  buildCourseTemplate, courseTemplateFilename, MAX_BULK_COURSE_ROWS,
} from '../../worker/lib/course-import.js';
import type { InstitutionOption } from '@/lib/institutions';
import { useAuth } from '@/lib/auth';
import { fmtDateTime, getLocation } from '@/lib/device';
import { btnDanger, btnPrimary, btnSecondary, Card, Empty, ErrorBox, Field, inputCls, kindLabel, Loading, Reasons, Stat, StatusBadge, useAsync, usePolling } from '@/components/common';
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
      <div><p className="text-xs font-black uppercase tracking-widest text-ink-secondary">{institution ? 'Institution interface' : 'Company / parastatal interface'}</p>
      <h1 className="text-3xl font-black">{organisation?.name}</h1>
      <p className="text-ink-secondary">Welcome, {user?.name} ({user?.role}). Invite code: <strong className="font-mono text-ink">{organisation?.invite_code ?? '—'}</strong>
      {institution && organisation?.profile_code && <> · {organisation.profile_regulator} profile code: <strong className="font-mono text-ink">{organisation.profile_code}</strong></>}</p></div>
      <div className="flex gap-2">
        <Link className={btnPrimary} to="/app/members"><Users className="h-4 w-4" /> {institution ? 'Manage Students' : 'Manage Employees'}</Link>
        {institution ? <Link className={btnSecondary} to="/app/sessions"><Play className="h-4 w-4" /> Start session</Link>
          : <><Link className={btnSecondary} to="/app/board"><ClipboardList className="h-4 w-4" /> Live board</Link>
            <Link className={btnSecondary} to="/app/teams"><CalendarClock className="h-4 w-4" /> Teams & shifts</Link></>}
        <Link className={btnSecondary} to="/app/insights"><Sparkles className="h-4 w-4" /> Insights</Link>
      </div>
    </div>
    <ErrorBox error={error} />
    {institution && !organisation?.profile_code && user?.role === 'admin' && <LinkInstitutionProfile />}
    {s && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label={memberWord(institution)} value={s.members} />
      {institution ? <><Stat label="Courses" value={s.courses} /><Stat label="Live sessions" value={s.activeSessions} /></>
        : <><Stat label="Teams / shifts" value={s.teams} /><Stat label="Present today" value={s.presentToday} hint={`${s.lateToday} late · ${s.absentToday} not checked in`} /></>}
      <Stat label="Flagged for review" value={s.flagged} hint="Human decision required" />
      <Stat label="Attendance today" value={s.todayAttendance} />
    </div>}
    <div className="grid gap-5 lg:grid-cols-2">
      <Card title="Recent attendance" action={<Link className="text-sm font-bold text-brand-hover" to="/app/history">View history</Link>}>
        {data?.recent?.length ? <div className="space-y-2">{data.recent.map((a) => (
          <div key={a.id} className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2">
            <span className="text-sm"><strong>{a.member_name}</strong> <span className="text-ink-secondary">{a.external_id}</span><br /><span className="text-xs text-ink-secondary capitalize">{kindLabel(a.kind)} · {fmtDateTime(a.timestamp)}</span></span>
            <StatusBadge status={a.status} />
          </div>))}</div> : <Empty text={institution ? 'No attendance yet. Start a session to begin.' : 'No attendance yet. Employees check in from the Check-in page.'} />}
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
        <select className="rounded-xl border border-line px-2 text-sm font-bold" value={regulator}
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
            className="block w-full rounded-xl border border-line px-3 py-2 text-left text-sm hover:border-brand hover:bg-brand-soft">
            <strong>{inst.n}</strong> <span className="text-ink-secondary">· {inst.t} · {inst.regulator} code {profileCodeOf(inst)}</span>
          </button>))}
      </div>}
      {found && <div className="rounded-xl bg-brand-soft px-4 py-3 text-sm font-bold text-brand-hover">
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
    urgent: 'border-absent bg-absent-bg',
    review: 'border-late bg-late-bg',
    info: 'border-line bg-brand-soft',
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
            <Sparkles className="h-4 w-4 text-late-text" /><h3 className="font-black">{insight.title}</h3>
            <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-black uppercase">{insight.severity}</span>
            <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-bold text-ink-secondary">{insight.modelGenerated ? 'Model-worded summary' : 'Deterministic analysis'}</span>
          </div>
          <p className="mt-2 text-sm text-ink">{insight.summary}</p>
          <p className="mt-2 text-xs text-ink-secondary">Evidence: {formatEvidence(insight.evidence)}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link className={btnSecondary} to="/app/history?status=flagged"><Flag className="h-4 w-4" /> View flagged records</Link>
            {insight.id && <button className={btnSecondary} onClick={() => void dismiss(insight.id)}>Dismiss with note</button>}
          </div>
        </article>))}
    </div> : <Empty text="No insights yet — refresh after attendance is recorded." />}
    {data?.note && <p className="mt-3 text-xs text-ink-secondary">{data.note}</p>}
  </Card>;
}

export function AnalysisPage() {
  const institution = isInstitution();
  const scopes = institution
    ? [{ value: 'course', label: 'Course / class' }, { value: 'department', label: 'Department' }]
    : [{ value: 'team', label: 'Team / shift' }, { value: 'unit', label: 'Unit' }];
  const [scope, setScope] = useState(scopes[0].value);
  const [scopeId, setScopeId] = useState('');
  const [threshold, setThreshold] = useState(75);
  const [options, setOptions] = useState<{ id: string; name: string }[]>([]);
  const [analysis, setAnalysis] = useState<any>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setScopeId(''); setAnalysis(null);
    const load = async () => {
      try {
        if (scope === 'course') setOptions((await api.courses()).courses.map((c: any) => ({ id: c.id, name: c.course_name })));
        else if (scope === 'team') setOptions((await api.teams()).teams.map((t: any) => ({ id: t.id, name: t.name })));
        else setOptions((await api.departments()).departments.map((d: any) => ({ id: d.id, name: d.name })));
      } catch (e) { setError(e); }
    };
    void load();
  }, [scope]);

  const run = async () => {
    if (!scopeId) { toast.error(`Choose a ${scopes.find((s) => s.value === scope)?.label.toLowerCase()} first`); return; }
    setBusy(true);
    try { setAnalysis((await api.analysis(scope, scopeId, threshold)).analysis); setError(null); }
    catch (e) { setError(e); } finally { setBusy(false); }
  };
  const a = analysis; const s = a?.summary;
  const people = institution ? 'students' : 'employees';
  const memberTable = (title: string, rows: any[], empty: string) => (
    <Card title={`${title} (${rows.length})`}>
      {rows.length ? <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead><tr className="border-b border-line text-ink-secondary">
          <th className="py-2 pr-3">Name</th><th className="py-2 pr-3">ID</th><th className="py-2 pr-3">Attended</th>
          <th className="py-2 pr-3">Attendance</th><th className="py-2 pr-3">Absent streak</th><th className="py-2">Manual bypass</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.memberId} className="border-b border-line">
          <td className="py-2 pr-3 font-semibold">{r.name}</td><td className="py-2 pr-3">{r.externalId}</td>
          <td className="py-2 pr-3">{r.attended}/{r.expected}</td>
          <td className="py-2 pr-3">{r.attendancePct === null ? '—' : `${r.attendancePct}%`}</td>
          <td className="py-2 pr-3">{r.absenceStreak}</td><td className="py-2">{r.manual}</td></tr>)}</tbody>
      </table></div> : <Empty text={empty} />}
    </Card>);

  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-3xl font-black">Analysis</h1>
        <p className="text-ink-secondary">Analyse a {institution ? 'class or department' : 'team or unit'}: who is liable to fail, who is not attending, and what to do next. Deterministic, evidence-based — human decides.</p></div>
      {a && <div className="flex gap-2">
        <a className={btnSecondary} href={api.analysisCsvUrl(scope, scopeId, threshold)}><Download className="h-4 w-4" /> Export CSV</a>
        <button className={btnSecondary} onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</button>
      </div>}
    </div>
    <ErrorBox error={error} />
    <Card title="Choose what to analyse">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_160px_auto] lg:items-end">
        <Field label="Analyse by"><select className={inputCls} value={scope} onChange={(e) => setScope(e.target.value)}>
          {scopes.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>
        <Field label={scopes.find((o) => o.value === scope)?.label ?? 'Group'}>
          <select className={inputCls} value={scopeId} onChange={(e) => setScopeId(e.target.value)}>
            <option value="">Select…</option>{options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select></Field>
        <Field label="Threshold % (exam eligibility)">
          <input type="number" min={1} max={100} className={inputCls} value={threshold}
            onChange={(e) => setThreshold(Math.min(100, Math.max(1, Number(e.target.value) || 75)))} /></Field>
        <button className={btnPrimary} disabled={busy} onClick={() => void run()}>
          <BarChart3 className="h-4 w-4" /> {busy ? 'Analysing…' : 'Analyse'}</button>
      </div>
      {!options.length && <p className="mt-3 text-sm text-ink-secondary">No {scopes.find((o) => o.value === scope)?.label.toLowerCase()} records yet — create one first, then return here.</p>}
    </Card>
    {a && s && <>
      <h2 className="text-xl font-black">{a.scopeName} <span className="text-sm font-semibold text-ink-secondary">· threshold {a.threshold}%</span></h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={institution ? 'Students' : 'Employees'} value={s.members} />
        <Stat label={institution ? 'Sessions held' : 'Workdays observed'} value={s.eventsHeld} />
        <Stat label="Average attendance" value={s.averagePct === null ? '—' : `${s.averagePct}%`} />
        <Stat label={`Below ${a.threshold}% — liable to fail`} value={s.atRiskCount} hint={`${s.notAttendingCount} not attending recently`} />
        <Stat label="Present (verified/present)" value={s.counts.verified + s.counts.present} />
        <Stat label="Late" value={s.counts.late} />
        <Stat label="Flagged / blocked" value={`${s.counts.flagged} / ${s.counts.blocked}`} hint="Flagged needs your review" />
        <Stat label="Manual bypass" value={s.manualBypassCount} hint={`${s.manualRatePct}% of expected`} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Attendance distribution">
          <div className="space-y-2">{a.distribution.map((b: any) => (
            <div key={b.label} className="flex items-center gap-3 text-sm">
              <span className="w-20 shrink-0 font-semibold">{b.label}</span>
              <span className="h-3 rounded-sm bg-brand" style={{ width: `${s.members ? Math.max(2, (b.count / s.members) * 100) : 2}%` }} />
              <span className="text-ink-secondary">{b.count} {people}</span>
            </div>))}</div>
        </Card>
        <Card title="Manual bypass reasons">
          {a.manualByReason.length ? <div className="space-y-2">{a.manualByReason.map((r: any) => (
            <p key={r.reason} className="flex justify-between border-b border-line pb-2 text-sm">
              <span>{r.reason}</span><strong>{r.count}</strong></p>))}</div>
            : <Empty text="No manual bypass recorded for this group." />}
        </Card>
      </div>
      <Card title={institution ? 'Trend by session' : 'Trend by workday'}>
        {a.trend.length ? <div className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead><tr className="border-b border-line text-ink-secondary"><th className="py-2 pr-3">{institution ? 'Session' : 'Day'}</th>
            <th className="py-2 pr-3">Present</th><th className="py-2">Attendance</th></tr></thead>
          <tbody>{a.trend.map((t: any) => <tr key={t.eventId} className="border-b border-line">
            <td className="py-2 pr-3">{t.label} <span className="text-ink-secondary">· {fmtDateTime(t.timestamp)}</span></td>
            <td className="py-2 pr-3">{t.present}/{t.expected}</td>
            <td className="py-2">{t.attendancePct === null ? '—' : `${t.attendancePct}%`}</td></tr>)}</tbody>
        </table></div> : <Empty text="No sessions/workdays recorded yet." />}
      </Card>
      {memberTable(`Liable to fail — below ${a.threshold}%`, a.atRisk, `Nobody is below ${a.threshold}%.`)}
      {memberTable('Not attending (none attended, or absent last 3+)', a.notAttending, 'Everyone has attended recently.')}
      {memberTable('Strong attenders (90%+)', a.strong, 'No one at 90% yet.')}
      {memberTable('All members, lowest attendance first', a.members, 'No members in this group.')}
      <Card title="Advice">
        <div className="space-y-4">
          {a.advice.filter((x: any) => x.audience === 'staff').map((x: any) => (
            <div key={x.title}><p className="font-bold">{x.title}</p><p className="text-sm text-ink-secondary">{x.detail}</p></div>))}
          {a.advice.filter((x: any) => x.audience === 'students').map((x: any) => (
            <div key={x.title} className="rounded-md border border-line bg-brand-soft p-3">
              <p className="font-bold">{x.title}</p><p className="text-sm text-ink-secondary">{x.detail}</p></div>))}
          <p className="text-xs text-ink-secondary">{a.note}</p>
        </div>
      </Card>
    </>}
  </div>;
}

export function InsightsPage() {
  return <div className="space-y-5"><div><h1 className="text-3xl font-black">Insights</h1><p className="text-ink-secondary">Evidence-cited attendance analysis and possible proxy patterns. Lecturer/manager decides every case.</p></div><InsightsPanel /></div>;
}

export function Structure() {
  const { organisation, user } = useAuth(); const institution = organisation?.type === 'institution';
  const [departments, setDepartments] = useState<any[]>([]); const [users, setUsers] = useState<any[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [dept, setDept] = useState({ name: '', kind: institution ? 'department' : 'unit' });
  const [editingDept, setEditingDept] = useState<any>(null);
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
    <p className="text-ink-secondary">Invite code for members: <strong className="font-mono">{organisation?.invite_code ?? '—'}</strong></p></div>
    <ErrorBox error={error} />
    <div className="grid gap-5 lg:grid-cols-2">
      <Card title={institution ? 'Departments' : 'Departments / units'}>
        <form className="mb-4 flex gap-2" onSubmit={async (e) => { e.preventDefault(); try {
          if (editingDept) { await api.updateDepartment(editingDept.id, dept); setEditingDept(null); toast.success('Updated'); }
          else { await api.createDepartment(dept); toast.success('Added'); }
          setDept({ ...dept, name: '' }); await load();
        } catch (err) { toast.error(err instanceof Error ? err.message : 'Failed'); } }}>
          <input required className={inputCls} value={dept.name} onChange={(e) => setDept({ ...dept, name: e.target.value })} placeholder={institution ? 'Computer Science' : 'Registry Unit'} />
          <select className="rounded-xl border border-line px-2 text-sm" value={dept.kind} onChange={(e) => setDept({ ...dept, kind: e.target.value })}>
            <option value="department">Department</option><option value="unit">Unit</option><option value="branch">Branch</option><option value="faculty">Faculty</option>
          </select>
          <button className={btnPrimary}>{editingDept ? 'Save' : <Plus className="h-4 w-4" />}</button>
          {editingDept && <button type="button" className={btnSecondary} onClick={() => { setEditingDept(null); setDept({ ...dept, name: '' }); }}>Cancel</button>}
        </form>
        {departments.length ? <div className="space-y-2">{departments.map((d) => (
          <div key={d.id} className="flex items-center justify-between rounded-xl border border-line px-3 py-2">
            <span className="text-sm"><strong>{d.name}</strong> <span className="capitalize text-ink-secondary">· {d.kind}</span></span>
            {user?.role === 'admin' && <span className="flex gap-1.5">
              <button className={btnSecondary} onClick={() => { setEditingDept(d); setDept({ name: d.name, kind: d.kind }); }}><Pencil className="h-4 w-4" /> Edit</button>
              <button className={btnDanger} onClick={async () => { if (confirm(`Delete ${d.name}?`)) { await api.deleteDepartment(d.id); await load(); } }}><Trash2 className="h-4 w-4" /></button>
            </span>}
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
            <div key={u.id} className="flex items-center justify-between rounded-xl border border-line px-3 py-2">
              <span className="text-sm"><strong>{u.name}</strong><br /><span className="text-ink-secondary">{u.email} · {u.role}</span></span>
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
      <p className="text-sm text-ink-secondary">Load many courses at once: select the department, download the template, fill it in Excel or Google Sheets, then upload it back. Rows naming another department in the file are honoured, so one file can cover several departments. Courses whose code already exists are skipped, never overwritten.</p>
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
      {!departments.length && <div className="rounded-xl border border-late bg-late-bg p-3 text-sm text-late-text">
        No departments yet. {isAdmin ? 'Create the first department here, then download its template.' : 'Ask your institution admin to create departments first (Departments & staff page).'}
      </div>}
      {isAdmin && <div className="flex flex-wrap gap-2">
        <input className={`${inputCls} max-w-xs`} value={newDepartment} onChange={(e) => setNewDepartment(e.target.value)} placeholder="New department name" />
        <button type="button" className={btnSecondary} onClick={createDepartment}><Plus className="h-4 w-4" /> Create department</button>
      </div>}
      <div
        className="rounded-md border border-dashed border-line p-4 text-center"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); void readFile(e.dataTransfer.files?.[0]); }}>
        <FileSpreadsheet className="mx-auto h-6 w-6 text-ink-secondary" />
        <p className="mt-1 text-sm font-bold">Step 3 — Upload the filled CSV</p>
        <p className="text-xs text-ink-secondary">Drag and drop the file here, or choose it. Delete the 2 example rows in the template before uploading. Required columns: course_code, course_title. Optional: credit_units, level (ND1/HND2/100 Level…), semester (First/Second), programme, session_year, lecturer_email.</p>
        <label className={`${btnSecondary} mt-3 cursor-pointer`}>
          <Upload className="h-4 w-4" /> Choose CSV file
          <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void readFile(e.target.files?.[0])} />
        </label>
        {fileName && <p className="mt-2 text-sm font-semibold">{fileName} — {rows.length} row{rows.length === 1 ? '' : 's'}</p>}
      </div>
      {parseError && <div className="rounded-xl border border-absent bg-absent-bg p-3 text-sm text-absent-text">{parseError}</div>}
      {!!unknownColumns.length && <p className="text-xs text-late-text">Ignored unknown column{unknownColumns.length === 1 ? '' : 's'}: {unknownColumns.join(', ')}</p>}
      {!!preview.length && <>
        <p className="text-sm font-bold">Preview: {ready} ready · {duplicates} duplicate (will skip) · {invalid} invalid (will fail)</p>
        <div className="max-h-80 overflow-auto rounded-xl border border-line">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead><tr className="border-b bg-canvas text-xs uppercase text-ink-secondary">
              <th className="px-3 py-2">Row</th><th>Code</th><th>Title</th><th>Units</th><th>Level</th><th>Semester</th><th>Department</th><th>Status</th>
            </tr></thead>
            <tbody>{preview.map((p, i) => {
              const r = rows[i];
              return <tr key={p.rowNumber} className="border-b border-line align-top">
                <td className="px-3 py-2">{p.rowNumber}</td>
                <td className="font-mono font-bold">{r.course_code || '—'}</td>
                <td>{r.course_title || '—'}</td>
                <td>{r.credit_units || '—'}</td><td>{p.course?.level ?? r.level ?? '—'}</td>
                <td>{p.course?.semester ?? r.semester ?? '—'}</td>
                <td>{p.course?.department ?? r.department ?? department?.name ?? '—'}</td>
                <td className={p.status === 'ready' ? 'font-bold text-brand' : p.status === 'duplicate' ? 'font-bold text-late-text' : 'font-bold text-absent-text'}>
                  {p.status === 'ready' ? 'Ready' : p.status === 'duplicate' ? 'Duplicate — skip' : 'Invalid'}
                  {!!p.errors.length && <span className="block text-xs font-normal text-ink-secondary">{p.errors.join('; ')}</span>}
                </td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <button type="button" className={btnPrimary} disabled={!ready || importing || !department} onClick={importRows}>
          <Upload className="h-4 w-4" /> {importing ? 'Importing…' : `Step 4 — Import ${ready} course${ready === 1 ? '' : 's'}`}
        </button>
        {!department && <p className="text-xs text-late-text">Select the department in Step 1 before importing.</p>}
      </>}
      {report && <div className="rounded-xl border border-line bg-brand-soft p-3 text-sm">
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
    <div><h1 className="text-3xl font-black">Courses</h1><p className="text-ink-secondary">Students only sign attendance for courses they registered for.</p></div>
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
        return <article key={c.id} className="rounded-xl border border-line p-4">
          <div className="flex items-start justify-between gap-2"><div><h3 className="font-black">{c.course_name}</h3>
          <p className="text-sm text-ink-secondary">{c.department_name ?? ''} {c.programme ?? ''} {c.year_of_study ?? ''} {c.semester ?? ''}{c.credit_units ? ` · ${c.credit_units} units` : ''}{c.source ? ` · ${c.source}` : ''}</p></div>
          {live && <span className="rounded-full bg-absent-bg px-2 py-1 text-xs font-black text-absent-text">LIVE</span>}</div>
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
    const [teams, departments, users, teamMembers] = await Promise.all([api.teams(), api.departments(), api.users().catch(() => ({ users: [] })), api.teamMembers().catch(() => ({ teamMembers: [] }))]);
    return { teams: teams.teams, departments: departments.departments, users: users.users, teamMembers: teamMembers.teamMembers };
  }, []);
  const [form, setForm] = useState({ name: '', shiftStart: '08:00', shiftEnd: '16:00', graceMinutes: '10', managerId: '', departmentId: '', latitude: '', longitude: '' });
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
    <div><h1 className="text-3xl font-black">Teams & shifts</h1><p className="text-ink-secondary">Check-in is checked against shift start + grace minutes, inside 300 metres.</p></div>
    <ErrorBox error={error} />
    <Card title={editing ? `Edit ${editing.name}` : 'Add team / shift'}>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Team / unit name"><input required className={inputCls} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Registry Unit" /></Field>
        <Field label="Shift start"><input type="time" className={inputCls} value={form.shiftStart} onChange={(e) => set('shiftStart', e.target.value)} /></Field>
        <Field label="Shift end"><input type="time" className={inputCls} value={form.shiftEnd} onChange={(e) => set('shiftEnd', e.target.value)} /></Field>
        <Field label="Grace minutes"><input type="number" min="0" className={inputCls} value={form.graceMinutes} onChange={(e) => set('graceMinutes', e.target.value)} /></Field>
        <Field label="Manager"><select className={inputCls} value={form.managerId} onChange={(e) => set('managerId', e.target.value)}><option value="">Assign later / me</option>{data?.users.filter((u) => ['manager', 'admin'].includes(u.role)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        <Field label="Department / unit"><select className={inputCls} value={form.departmentId} onChange={(e) => set('departmentId', e.target.value)}><option value="">No unit</option>{data?.departments.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        <div className="flex items-end"><button type="button" className={btnSecondary} onClick={async () => { try { const f = await getLocation(); setForm((x) => ({ ...x, latitude: String(f.latitude), longitude: String(f.longitude) })); toast.success('Workplace location captured'); } catch (err) { toast.error(err instanceof Error ? err.message : 'Location failed'); } }}><MapPin className="h-4 w-4" /> Use workplace location</button></div>
        <div className="flex items-end gap-2"><button className={btnPrimary}>{editing ? 'Save team' : 'Add team'}</button>{editing && <button type="button" className={btnSecondary} onClick={() => setEditing(null)}>Cancel</button>}</div>
      </form>
    </Card>
    <Card title="All teams">
      {data?.teams.length ? <div className="grid gap-3 md:grid-cols-2">{data.teams.map((t) => (

        <article key={t.id} className="rounded-xl border border-line p-4">
          <h3 className="font-black">{t.name}</h3>
          <p className="text-sm text-ink-secondary">Shift {t.shift_start ?? '—'}–{t.shift_end ?? '—'} · grace {t.grace_minutes ?? 10} min · radius {t.radius_m ?? 300} m{t.latitude == null ? ' · location not set' : ''} · {(data?.teamMembers ?? []).filter((m: any) => m.team_id === t.id).length} employees</p>
          <div className="mt-3 flex gap-2">
            <Link className={btnPrimary} to="/app/board">Live board</Link>
            <button className={btnSecondary} onClick={() => { setEditing(t); setForm({ name: t.name, shiftStart: t.shift_start ?? '08:00', shiftEnd: t.shift_end ?? '16:00', graceMinutes: String(t.grace_minutes ?? 10), managerId: t.manager_id ?? '', departmentId: (t as any).department_id ?? '', latitude: t.latitude == null ? '' : String(t.latitude), longitude: t.longitude == null ? '' : String(t.longitude) }); }}>Edit</button>
            <button className={btnDanger} onClick={async () => { if (confirm(`Delete ${t.name}?`)) { await api.deleteTeam(t.id); await reload(); } }}><Trash2 className="h-4 w-4" /></button>
          </div>
        </article>))}</div> : <Empty text="No teams yet. Add the first team/shift above." />}
    </Card>
  </div>;
}

function StudentIdModal({ member, organisation, enrollments, teams = [], onClose }: { member: Member; organisation: any; enrollments: any[]; teams?: string[]; onClose: () => void }) {
  const institution = organisation?.type === 'institution';
  const qrValue = JSON.stringify({ attendix: 'member', organisationId: organisation?.id, inviteCode: organisation?.invite_code, memberId: member.id, externalId: member.external_id });
  const units = enrollments.reduce((n, e) => n + (Number(e.credit_units) || 0), 0);
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-ink/60 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg space-y-4">
        <section id="attendix-student-id" className="overflow-hidden rounded-lg bg-brand-hover p-6 text-brand-text">
          <div className="flex flex-wrap items-center justify-between gap-5">
            <div className="min-w-0">
              <p className="text-xs font-black uppercase tracking-[0.25em] text-brand-text">Attendix · {organisation?.name}</p>
              <h2 className="mt-2 text-3xl font-black">{member.name}</h2>
              <p className="mt-1 font-mono text-brand-text">{member.external_id}</p>
              <p className="mt-2 text-sm text-brand-text/80">{[member.department_name, member.programme, member.year_of_study, member.session_year, member.semester ? `${member.semester} semester` : ''].filter(Boolean).join(' · ')}</p>
              {member.institution_name && <p className="mt-1 text-sm text-brand-text/80">{member.institution_name}</p>}
              <p className="mt-3 inline-flex rounded-full bg-surface/10 px-3 py-1 text-xs font-bold">{member.passkey_enrolled ? 'Passkey enrolled' : 'Passkey not enrolled yet'}{institution ? ` · ${enrollments.length} courses · ${units} credit units` : teams.length ? ` · ${teams.join(', ')}` : ' · No team/shift assigned'}</p>
            </div>
            <div className="rounded-md bg-surface p-3"><QRCodeSVG value={qrValue} size={170} /></div>
          </div>
          <p className="mt-4 text-xs text-brand-text/80">Personal QR for {institution ? 'lecturer' : 'manager'}-confirmed sign-in when the {institution ? 'student' : 'employee'} has no device. That path is recorded manual with a reason.</p>
        </section>
        <div className="flex justify-end gap-2">
          <button className={btnSecondary} onClick={() => window.print()}><Printer className="h-4 w-4" /> Print ID</button>
          <button className={btnPrimary} onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

function ManageStudentCourses({ member, courses, enrollments, reload, onClose }: {
  member: Member; courses: Course[]; enrollments: any[]; reload: () => Promise<void>; onClose: () => void;
}) {
  const [rows, setRows] = useState<any[]>(enrollments);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [curriculum, setCurriculum] = useState<any>(null);
  const [currLevel, setCurrLevel] = useState(member.year_of_study ?? '');
  const [currSemester, setCurrSemester] = useState(member.semester ?? 'First');
  const [currSelected, setCurrSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { loadCurriculum().then(setCurriculum).catch(() => {}); }, []);
  const currResult = member.programme && currLevel && currSemester
    ? curriculumCourses(curriculum, member.programme, currLevel, currSemester) : null;
  const enrolledIds = new Set(rows.map((e) => e.course_id));
  const available = courses.filter((c) => !enrolledIds.has(c.id)
    && `${c.course_name} ${c.course_code ?? ''} ${c.department_name ?? ''}`.toLowerCase().includes(search.toLowerCase()));
  const units = rows.reduce((n, e) => n + (Number(e.credit_units) || 0), 0);
  const apply = async (fn: () => Promise<any>, message: string) => {
    setBusy(true);
    try { const r = await fn(); setRows(r.enrollments ?? rows); setSelected([]); setCurrSelected([]); toast.success(message); await reload(); }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Failed'); }
    finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-[70] overflow-y-auto bg-ink/60 p-4" role="dialog" aria-modal="true">
      <div className="mx-auto my-6 w-full max-w-3xl">
        <Card title={`Manage courses — ${member.name}`}
          subtitle={`${member.external_id} · ${[member.programme, member.year_of_study].filter(Boolean).join(' · ')} · ${rows.length} courses · ${units} credit units`}
          action={<button className={btnSecondary} onClick={onClose}><X className="h-4 w-4" /> Close</button>}>
          <div className="space-y-5">
            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-black uppercase tracking-wide text-ink-secondary">Registered courses</p>
                {rows.length > 0 && <button className={btnDanger} disabled={busy} onClick={() => {
                  if (confirm(`Drop ALL ${rows.length} courses for ${member.name}? You can assign another set after.`))
                    void apply(() => api.dropAllMemberCourses(member.id), 'All courses dropped — assign another set below');
                }}><Trash2 className="h-4 w-4" /> Drop all courses</button>}
              </div>
              {rows.length ? <div className="space-y-2">{rows.map((e) => (
                <div key={e.course_id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line px-4 py-3">
                  <span className="text-sm"><strong>{e.course_name}</strong>
                    <span className="block text-xs text-ink-secondary">{[e.credit_units ? `${e.credit_units} credit units` : '', e.level, e.semester ? `${e.semester} semester` : '', e.source].filter(Boolean).join(' · ')}</span></span>
                  <span className="flex items-center gap-2"><StatusBadge status={e.status ?? 'registered'} />
                    <button className={btnDanger} disabled={busy} onClick={() => void apply(() => api.dropMemberCourse(member.id, e.course_id), 'Course dropped')}>Drop</button></span>
                </div>))}</div> : <Empty text="No courses registered for this student yet. Assign courses below." />}
            </div>
            <div>
              <p className="mb-2 text-xs font-black uppercase tracking-wide text-ink-secondary">Assign another course (institution courses)</p>
              <input className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search course code / title / department…" />
              <div className="mt-2 grid max-h-56 gap-2 overflow-y-auto sm:grid-cols-2">
                {available.length ? available.map((c) => (
                  <label key={c.id} className={`flex cursor-pointer gap-2 rounded-md border p-3 text-sm ${selected.includes(c.id) ? 'border-brand bg-brand-soft' : 'border-line'}`}>
                    <input type="checkbox" checked={selected.includes(c.id)}
                      onChange={(ev) => setSelected((ids) => ev.target.checked ? [...ids, c.id] : ids.filter((id) => id !== c.id))} />
                    <span><strong>{c.course_name}</strong><span className="block text-xs text-ink-secondary">{[c.department_name, c.year_of_study, c.credit_units ? `${c.credit_units} units` : ''].filter(Boolean).join(' · ')}</span></span>
                  </label>)) : <Empty text="No matching institution courses. Create courses on the Courses page or use NBTE curriculum below." />}
              </div>
              <button className={`${btnPrimary} mt-3`} disabled={busy || !selected.length}
                onClick={() => void apply(() => api.assignMemberCourses(member.id, { courseIds: selected }), 'Course(s) assigned')}>
                <Plus className="h-4 w-4" /> Assign selected ({selected.length})
              </button>
            </div>
            {member.programme && <div>
              <p className="mb-2 text-xs font-black uppercase tracking-wide text-ink-secondary">Assign from NBTE curriculum — {member.programme}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Level"><select className={inputCls} value={currLevel} onChange={(e) => { setCurrLevel(e.target.value); setCurrSelected([]); }}>
                  <option value="">Select level</option>
                  {levelsForProgramme(member.programme, member.institution_type ?? '').map((l: string) => <option key={l} value={l}>{l}</option>)}
                </select></Field>
                <Field label="Semester"><select className={inputCls} value={currSemester} onChange={(e) => { setCurrSemester(e.target.value); setCurrSelected([]); }}>
                  <option>First</option><option>Second</option></select></Field>
              </div>
              {currResult ? <>
                <div className="mt-3 grid max-h-56 gap-2 overflow-y-auto sm:grid-cols-2">{currResult.courses.map((c: any) => (
                  <label key={c.code} className={`flex cursor-pointer gap-2 rounded-md border p-3 text-sm ${currSelected.includes(c.code) ? 'border-brand bg-brand-soft' : 'border-line'}`}>
                    <input type="checkbox" checked={currSelected.includes(c.code)}
                      onChange={(ev) => setCurrSelected((ids) => ev.target.checked ? [...ids, c.code] : ids.filter((id) => id !== c.code))} />
                    <span><strong>{c.code}</strong> — {c.title}<span className="block text-xs text-ink-secondary">{c.creditUnits ? `${c.creditUnits} credit units · ` : ''}NBTE curriculum</span></span>
                  </label>))}</div>
                <button className={`${btnPrimary} mt-3`} disabled={busy || !currSelected.length}
                  onClick={() => void apply(() => api.assignMemberCourses(member.id, {
                    curriculumCourses: currResult.courses.filter((c: any) => currSelected.includes(c.code))
                      .map((c: any) => ({ code: c.code, title: c.title, creditUnits: c.creditUnits, source: 'NBTE curriculum' })),
                    level: currLevel, semester: currSemester,
                    status: currLevel !== member.year_of_study ? 'carryover' : 'registered',
                  }), 'Curriculum course(s) assigned')}>
                  <BookOpen className="h-4 w-4" /> Assign curriculum courses ({currSelected.length})
                </button>
              </> : <p className="mt-2 text-sm text-ink-secondary">Curriculum courses are not loaded for this programme/level/semester — assign from institution courses above.</p>}
            </div>}
          </div>
        </Card>
      </div>
    </div>
  );
}


function ManageTeams({ member, teams, assigned, reload, onClose }: {
  member: Member; teams: Team[]; assigned: string[]; reload: () => Promise<void>; onClose: () => void;
}) {
  const [selected, setSelected] = useState<string[]>(assigned);
  const [busy, setBusy] = useState(false);
  const save = async (ids: string[], message: string) => {
    setBusy(true);
    try { await api.setMemberTeams(member.id, ids); setSelected(ids); toast.success(message); await reload(); }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Failed'); }
    finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-[70] overflow-y-auto bg-ink/60 p-4" role="dialog" aria-modal="true">
      <div className="mx-auto my-6 w-full max-w-2xl">
        <Card title={`Manage teams — ${member.name}`}
          subtitle={`${member.external_id} · ${selected.length} team/shift assignment${selected.length === 1 ? '' : 's'}`}
          action={<button className={btnSecondary} onClick={onClose}><X className="h-4 w-4" /> Close</button>}>
          <div className="space-y-4">
            {teams.length ? <div className="grid gap-2 sm:grid-cols-2">{teams.map((t) => (
              <label key={t.id} className={`flex cursor-pointer gap-2 rounded-md border p-3 text-sm ${selected.includes(t.id) ? 'border-brand bg-brand-soft' : 'border-line'}`}>
                <input type="checkbox" checked={selected.includes(t.id)}
                  onChange={(ev) => setSelected((ids) => ev.target.checked ? [...ids, t.id] : ids.filter((id) => id !== t.id))} />
                <span><strong>{t.name}</strong><span className="block text-xs text-ink-secondary">Shift {t.shift_start ?? '—'}–{t.shift_end ?? '—'} · grace {t.grace_minutes ?? 10} min</span></span>
              </label>))}</div>
              : <Empty text="No teams/shifts yet. Create them on the Teams & shifts page first." />}
            <div className="flex flex-wrap gap-2">
              <button className={btnPrimary} disabled={busy} onClick={() => void save(selected, 'Team assignment saved')}>Save assignment ({selected.length})</button>
              {selected.length > 0 && <button className={btnDanger} disabled={busy}
                onClick={() => { if (confirm(`Remove ${member.name} from all teams/shifts? You can assign another set after.`)) void save([], 'Removed from all teams — assign another set above'); }}>
                <Trash2 className="h-4 w-4" /> Remove from all teams</button>}
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}

function BulkMemberUpload({ institution, teams, reload }: { institution: boolean; teams: Team[]; reload: () => Promise<void> }) {
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [parseError, setParseError] = useState('');
  const [importing, setImporting] = useState(false);
  const [report, setReport] = useState<any>(null);
  const word = institution ? 'students' : 'employees';
  const downloadTemplate = () => {
    const header = institution ? 'name,matric,department,programme,level' : 'name,staff_id,unit,team';
    const example = institution
      ? 'Adaeze Okafor,HND/CS/010,Computer Science,HND Computer Science,HND1\nIbrahim Musa,ND/CS/021,Computer Science,ND Computer Science,ND1'
      : `Adaeze Okafor,STF001,Registry,${teams[0]?.name ?? 'Registry Unit'}\nIbrahim Musa,STF002,Accounts,${teams[0]?.name ?? 'Registry Unit'}`;
    const blob = new Blob([`${header}\n${example}\n`], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `attendix-${word}-template.csv`; a.click();
    URL.revokeObjectURL(url);
  };
  const readFile = async (file: File | undefined) => {
    if (!file) return;
    setReport(null); setFileName(file.name);
    const text = (await file.text()).replace(/^\uFEFF/, '');
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) { setParseError('CSV needs a header row and at least one data row.'); setRows([]); return; }
    const split = (line: string) => line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    const headers = split(lines[0]).map((h) => h.toLowerCase().replace(/\s+/g, '_'));
    const parsed = lines.slice(1, 501).map((line) => {
      const cells = split(line);
      return Object.fromEntries(headers.map((h, i) => [h, cells[i] ?? '']));
    });
    setParseError(lines.length > 501 ? 'Only the first 500 rows will be imported. Split the file for the rest.' : '');
    setRows(parsed);
  };
  const importRows = async () => {
    setImporting(true);
    try {
      const r = await api.bulkImportMembers({ rows });
      setReport(r);
      toast.success(`Imported ${r.created} ${word} (${r.skipped} skipped, ${r.failed} failed)`);
      setRows([]); setFileName('');
      await reload();
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Import failed'); }
    finally { setImporting(false); }
  };
  return <Card title={`Bulk upload ${word} (CSV)`}>
    <div className="space-y-4">
      <p className="text-sm text-ink-secondary">Download the template, fill it in Excel or Google Sheets, then upload it back. Existing {institution ? 'matric numbers' : 'staff IDs'} are skipped, never overwritten.{!institution && ' Team names must match Teams & shifts exactly to auto-assign.'}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnSecondary} onClick={downloadTemplate}><Download className="h-4 w-4" /> Download CSV template</button>
        <label className={`${btnSecondary} cursor-pointer`}><Upload className="h-4 w-4" /> Choose filled CSV
          <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void readFile(e.target.files?.[0])} /></label>
      </div>
      {fileName && <p className="text-sm font-semibold">{fileName} — {rows.length} row{rows.length === 1 ? '' : 's'} ready to preview</p>}
      {parseError && <p className="text-sm font-semibold text-late-text">{parseError}</p>}
      {!!rows.length && <>
        <div className="max-h-64 overflow-auto rounded-md border border-line">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead><tr className="border-b bg-canvas text-xs uppercase text-ink-secondary"><th className="px-3 py-2">Row</th><th>Name</th><th>{institution ? 'Matric' : 'Staff ID'}</th><th>{institution ? 'Department' : 'Unit'}</th><th>{institution ? 'Programme / level' : 'Team'}</th></tr></thead>
            <tbody>{rows.slice(0, 50).map((r, i) => <tr key={i} className="border-b border-line">
              <td className="px-3 py-2">{i + 2}</td><td className="font-bold">{r.name || '—'}</td>
              <td className="font-mono">{r.matric || r.staff_id || r.external_id || '—'}</td>
              <td>{r.department || r.unit || '—'}</td>
              <td>{institution ? [r.programme, r.level].filter(Boolean).join(' · ') || '—' : r.team || '—'}</td>
            </tr>)}</tbody>
          </table>
        </div>
        {rows.length > 50 && <p className="text-xs text-ink-secondary">Preview shows first 50 of {rows.length} rows.</p>}
        <button type="button" className={btnPrimary} disabled={importing} onClick={importRows}>
          <Upload className="h-4 w-4" /> {importing ? 'Importing…' : `Import ${rows.length} ${word}`}
        </button>
      </>}
      {report && <div className="rounded-md border border-line bg-brand-soft p-3 text-sm">
        <p className="font-black">Import finished: {report.created} created · {report.skipped} skipped · {report.failed} failed (of {report.total})</p>
        {!!report.results.filter((r: any) => r.status !== 'created' || r.reason).length &&
          <ul className="mt-1 list-disc pl-5">{report.results.filter((r: any) => r.status !== 'created' || r.reason).map((r: any) =>
            <li key={r.row}>Row {r.row} ({r.externalId ?? 'no ID'}): {r.status}{r.reason ? ` — ${r.reason}` : ''}</li>)}</ul>}
      </div>}
    </div>
  </Card>;
}

export function Members() {
  const institution = isInstitution(); const { user, organisation } = useAuth();
  const [search, setSearch] = useState('');
  const [fDept, setFDept] = useState(''); const [fProgramme, setFProgramme] = useState('');
  const [fLevel, setFLevel] = useState(''); const [fSession, setFSession] = useState('');
  const [viewId, setViewId] = useState<Member | null>(null);
  const [manageCourses, setManageCourses] = useState<Member | null>(null);
  const [manageTeams, setManageTeams] = useState<Member | null>(null);
  const [fTeam, setFTeam] = useState('');
  const { data, error, loading, reload } = useAsync(async () => {
    const [members, courses, teams, enrollments, teamMembers] = await Promise.all([
      api.members(), api.courses(), api.teams(), api.enrollments(), api.teamMembers(),
    ]);
    return { members: members.members, courses: courses.courses, teams: teams.teams, enrollments: enrollments.enrollments, teamMembers: teamMembers.teamMembers };
  }, []);
  const emptyForm = { name: '', externalId: '', departmentName: '', programme: '', yearOfStudy: '', sessionYear: '', semester: '', institutionName: '' };
  const [form, setForm] = useState(emptyForm);
  const [courseIds, setCourseIds] = useState<string[]>([]); const [teamIds, setTeamIds] = useState<string[]>([]);
  const [editing, setEditing] = useState<Member | null>(null);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const enrollmentsOf = (id: string) => (data?.enrollments ?? []).filter((e: any) => e.member_id === id);
  const startEdit = (m: Member) => {
    setEditing(m);
    setForm({ name: m.name, externalId: m.external_id, departmentName: m.department_name ?? '', programme: m.programme ?? '', yearOfStudy: m.year_of_study ?? '', sessionYear: m.session_year ?? '', semester: m.semester ?? '', institutionName: m.institution_name ?? '' });
    setCourseIds(enrollmentsOf(m.id).map((e: any) => e.course_id));
    setTeamIds(data?.teamMembers.filter((t: any) => t.member_id === m.id).map((t: any) => t.team_id) ?? []);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      if (editing) await api.updateMember(editing.id, { ...form, teamIds });
      else await api.createMember({ ...form, courseIds, teamIds });
      toast.success(editing ? `${memberSingular(institution)} details updated` : `${memberSingular(institution)} added`);
      setEditing(null); setCourseIds([]); setTeamIds([]); setForm(emptyForm);
      await reload();
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Failed'); }
  };
  const distinct = (key: keyof Member) => [...new Set((data?.members ?? []).map((m) => m[key]).filter(Boolean))] as string[];
  const filtered = (data?.members ?? []).filter((m) =>
    `${m.name} ${m.external_id} ${m.department_name ?? ''} ${m.programme ?? ''}`.toLowerCase().includes(search.toLowerCase())
    && (!fDept || m.department_name === fDept) && (!fProgramme || m.programme === fProgramme)
    && (!fLevel || m.year_of_study === fLevel) && (!fSession || m.session_year === fSession)
    && (!fTeam || (data?.teamMembers ?? []).some((t: any) => t.member_id === m.id && t.team_id === fTeam)));
  if (loading) return <Loading />;
  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-xs font-black uppercase tracking-widest text-ink-secondary">{institution ? 'Student register' : 'Employee register'}</p>
        <h1 className="text-4xl font-black tracking-tight">{institution ? 'Manage Students' : 'Manage Employees'}</h1>
        <p className="text-ink-secondary">{institution
          ? 'View student ID & QR, edit details, manage registered courses (drop, drop all, assign another), or delete a student.'
          : 'View employee ID & QR, edit details, manage teams/shifts (assign, remove, reassign), bulk upload, or delete an employee.'}</p>
      </div>
      <span className="rounded-full bg-brand/10 px-4 py-2 text-sm font-black text-brand">{filtered.length} shown</span>
    </div>
    <ErrorBox error={error} />
    <Card title={editing ? `Edit ${editing.name}` : `Add ${memberSingular(institution).toLowerCase()}`}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Full name"><input required className={inputCls} value={form.name} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label={institution ? 'Matric number' : 'Staff ID'}><input required className={inputCls} value={form.externalId} onChange={(e) => set('externalId', e.target.value)} /></Field>
          <Field label={institution ? 'Department' : 'Department / unit'}><input className={inputCls} value={form.departmentName} onChange={(e) => set('departmentName', e.target.value)} /></Field>
          {institution && <><Field label="Programme"><input className={inputCls} value={form.programme} onChange={(e) => set('programme', e.target.value)} /></Field>
          <Field label="Level"><input className={inputCls} value={form.yearOfStudy} onChange={(e) => set('yearOfStudy', e.target.value)} placeholder="ND1 / HND2 / 300 Level" /></Field>
          <Field label="Session"><input className={inputCls} value={form.sessionYear} onChange={(e) => set('sessionYear', e.target.value)} placeholder="2026/2027" /></Field>
          <Field label="Semester"><select className={inputCls} value={form.semester} onChange={(e) => set('semester', e.target.value)}>
            <option value="">Select semester</option><option>First</option><option>Second</option></select></Field>
          <Field label="Institution"><input className={inputCls} value={form.institutionName} onChange={(e) => set('institutionName', e.target.value)} /></Field></>}
        </div>
        {institution ? (!editing && <div><p className="mb-2 text-xs font-bold uppercase tracking-wide text-ink-secondary">Registered courses</p>
          <div className="flex flex-wrap gap-2">{data?.courses.map((c) => (
            <label key={c.id} className={`cursor-pointer rounded-full border px-3 py-1.5 text-sm font-semibold ${courseIds.includes(c.id) ? 'border-brand bg-brand-soft' : 'border-line'}`}>
              <input className="mr-1" type="checkbox" checked={courseIds.includes(c.id)} onChange={(e) => setCourseIds((ids) => e.target.checked ? [...ids, c.id] : ids.filter((id) => id !== c.id))} />{c.course_name}
            </label>))}</div></div>)
        : <div><p className="mb-2 text-xs font-bold uppercase tracking-wide text-ink-secondary">Teams / shifts</p>
          <div className="flex flex-wrap gap-2">{data?.teams.map((t) => (
            <label key={t.id} className={`cursor-pointer rounded-full border px-3 py-1.5 text-sm font-semibold ${teamIds.includes(t.id) ? 'border-brand bg-brand-soft' : 'border-line'}`}>
              <input className="mr-1" type="checkbox" checked={teamIds.includes(t.id)} onChange={(e) => setTeamIds((ids) => e.target.checked ? [...ids, t.id] : ids.filter((id) => id !== t.id))} />{t.name}
            </label>))}</div></div>}
        {editing && institution && <p className="text-sm text-ink-secondary">Courses are managed with the <strong>Manage courses</strong> action on the student row — drop, drop all, or assign another course there.</p>}
        <div className="flex gap-2"><button className={btnPrimary}>{editing ? 'Save changes' : `Add ${memberSingular(institution).toLowerCase()}`}</button>
        {editing && <button type="button" className={btnSecondary} onClick={() => { setEditing(null); setForm(emptyForm); }}>Cancel</button>}</div>
      </form>
    </Card>
    <BulkMemberUpload institution={institution} teams={data?.teams ?? []} reload={reload} />
    <Card title={`${institution ? 'Student register' : 'Employee register'} (${filtered.length})`}>
      <div className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <input className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={institution ? 'Search name / matric / department' : 'Search name / staff ID / unit'} />
        {!institution && <>
          <select className={inputCls} value={fDept} onChange={(e) => setFDept(e.target.value)}><option value="">All units</option>{distinct('department_name').map((v) => <option key={v} value={v}>{v}</option>)}</select>
          <select className={inputCls} value={fTeam} onChange={(e) => setFTeam(e.target.value)}><option value="">All teams/shifts</option>{(data?.teams ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        </>}
        {institution && <>
          <select className={inputCls} value={fDept} onChange={(e) => setFDept(e.target.value)}><option value="">All departments</option>{distinct('department_name').map((v) => <option key={v} value={v}>{v}</option>)}</select>
          <select className={inputCls} value={fProgramme} onChange={(e) => setFProgramme(e.target.value)}><option value="">All programmes</option>{distinct('programme').map((v) => <option key={v} value={v}>{v}</option>)}</select>
          <select className={inputCls} value={fLevel} onChange={(e) => setFLevel(e.target.value)}><option value="">All levels</option>{distinct('year_of_study').map((v) => <option key={v} value={v}>{v}</option>)}</select>
          <select className={inputCls} value={fSession} onChange={(e) => setFSession(e.target.value)}><option value="">All sessions</option>{distinct('session_year').map((v) => <option key={v} value={v}>{v}</option>)}</select>
        </>}
      </div>
      {filtered.length ? <div className="overflow-x-auto"><table className="w-full min-w-[860px] text-left text-sm">
        <thead><tr className="border-b text-xs uppercase text-ink-secondary"><th className="py-2">Name</th><th>{institution ? 'Matric' : 'Staff ID'}</th><th>Department</th><th>{institution ? 'Registered courses' : 'Teams'}</th><th>Passkey</th><th className="text-right">Actions</th></tr></thead>
        <tbody>{filtered.map((m) => {
          const rows = enrollmentsOf(m.id);
          const units = rows.reduce((n: number, e: any) => n + (Number(e.credit_units) || 0), 0);
          const carry = rows.filter((e: any) => e.status === 'carryover' || e.status === 'borrowed').length;
          return <tr key={m.id} className="border-b border-line align-top">
          <td className="py-3 font-bold">{m.name}</td><td className="py-3 font-mono">{m.external_id}</td>
          <td className="py-3">{m.department_name ?? '—'}{institution && (m.programme || m.institution_name) && <span className="block text-xs text-ink-secondary">{[m.programme, m.year_of_study, m.session_year, m.semester ? `${m.semester} semester` : '', m.institution_name].filter(Boolean).join(' · ')}</span>}</td>
          <td className="py-3">{institution
            ? rows.length ? <span>{rows.length} course{rows.length === 1 ? '' : 's'}{units ? ` · ${units} units` : ''}{carry ? <span className="ml-1"><StatusBadge status="carryover" /></span> : null}
                <span className="block max-w-xs truncate text-xs text-ink-secondary">{rows.map((e: any) => e.course_name).join(', ')}</span></span> : '—'
            : data?.teamMembers.filter((t: any) => t.member_id === m.id).map((t: any) => t.team_name).join(', ') || '—'}</td>
          <td className="py-3">{m.passkey_enrolled ? <span className="font-bold text-present-text">Enrolled</span> : <span className="text-late-text">Not yet</span>}</td>
          <td className="py-3"><div className="flex flex-wrap justify-end gap-1.5">
            <button className={btnSecondary} onClick={() => setViewId(m)}><IdCard className="h-4 w-4" /> View ID & QR</button>
            {institution
              ? <button className={btnSecondary} onClick={() => setManageCourses(m)}><BookOpen className="h-4 w-4" /> Manage courses</button>
              : <button className={btnSecondary} onClick={() => setManageTeams(m)}><CalendarClock className="h-4 w-4" /> Manage teams</button>}
            <button className={btnSecondary} onClick={() => startEdit(m)}><Pencil className="h-4 w-4" /> Edit</button>
            {user?.role === 'admin' && <button className={btnDanger} onClick={async () => {
              if (confirm(`Delete ${m.name} (${m.external_id})? Their ${institution ? 'courses' : 'team assignments'}, attendance history and passkey will be removed. This cannot be undone.`)) {
                try { await api.deleteMember(m.id); toast.success(`${memberSingular(institution)} deleted`); await reload(); }
                catch (err) { toast.error(err instanceof Error ? err.message : 'Delete failed'); }
              }
            }}><Trash2 className="h-4 w-4" /> Delete</button>}
          </div></td>
        </tr>; })}</tbody></table></div> : <Empty text={`No ${memberWord(institution).toLowerCase()} match. ${institution ? 'Students' : 'Employees'} appear here after registration or bulk upload.`} />}
    </Card>
    {viewId && <StudentIdModal member={viewId} organisation={organisation} enrollments={enrollmentsOf(viewId.id)}
      teams={(data?.teamMembers ?? []).filter((t: any) => t.member_id === viewId.id).map((t: any) => t.team_name)}
      onClose={() => setViewId(null)} />}
    {manageTeams && <ManageTeams member={manageTeams} teams={data?.teams ?? []}
      assigned={(data?.teamMembers ?? []).filter((t: any) => t.member_id === manageTeams.id).map((t: any) => t.team_id)}
      reload={reload} onClose={() => setManageTeams(null)} />}
    {manageCourses && <ManageStudentCourses member={manageCourses} courses={data?.courses ?? []}
      enrollments={enrollmentsOf(manageCourses.id)} reload={reload} onClose={() => setManageCourses(null)} />}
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
    <div><h1 className="text-3xl font-black">Course sessions</h1><p className="text-ink-secondary">Start from the lecture venue. Your location anchors the 300-metre geofence.</p></div>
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
        <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line px-4 py-3">
          <div><p className="font-black">{s.title || s.course_name} {s.is_active ? <span className="ml-1 rounded-full bg-absent-bg px-2 py-0.5 text-xs font-black text-absent-text">LIVE</span> : null}</p>
          <p className="text-sm text-ink-secondary">{s.course_name} · {fmtDateTime(s.start_time)} · {s.verified_count ?? 0} verified · {s.flagged_count ?? 0} flagged · {s.blocked_count ?? 0} blocked · {s.enrolled_count ?? 0} enrolled</p></div>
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

export const BYPASS_REASONS = [
  'No device / phone', 'Injury / medical', 'Application or device failure',
  'Approved absence / off-site', 'ID card checked in hall', 'Other',
];

/** Required stated reason for any manual bypass: preset + optional detail. */
function ReasonFields({ preset, setPreset, detail, setDetail }: {
  preset: string; setPreset: (v: string) => void; detail: string; setDetail: (v: string) => void;
}) {
  return <>
    <Field label="Reason for bypass (required)">
      <select required className={inputCls} value={preset} onChange={(e) => setPreset(e.target.value)}>
        <option value="">State the reason…</option>
        {BYPASS_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
      </select>
    </Field>
    <Field label={preset === 'Other' ? 'Detail (required)' : 'Detail (optional)'}>
      <input className={inputCls} required={preset === 'Other'} value={detail}
        onChange={(e) => setDetail(e.target.value)} placeholder="e.g. phone battery dead, seen in hall" />
    </Field>
  </>;
}

/** Camera scan of a member ID card QR, with paste-the-code fallback. */
function CardScanner({ onScan, memberWordLabel }: { onScan: (payload: string) => void; memberWordLabel: string }) {
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const elementId = `attendix-card-reader-${reactId}`;
  const scannerRef = useRef<any>(null);
  const [scanning, setScanning] = useState(false);
  const [pasted, setPasted] = useState('');
  const stop = useCallback(async () => {
    try { await scannerRef.current?.clear(); } catch { /* already stopped */ }
    scannerRef.current = null; setScanning(false);
  }, []);
  useEffect(() => () => { void stop(); }, [stop]);
  const start = async () => {
    try {
      const { Html5QrcodeScanner } = await import('html5-qrcode');
      setScanning(true);
      const scanner = new Html5QrcodeScanner(elementId, { fps: 10, qrbox: 240 }, false);
      scannerRef.current = scanner;
      scanner.render((decoded: string) => { void stop(); onScan(decoded); }, () => { /* keep scanning */ });
    } catch {
      setScanning(false);
      toast.error('Camera could not start. Paste the card code below, or select the person instead.');
    }
  };
  return <div className="space-y-3">
    {!scanning
      ? <button type="button" className={btnSecondary} onClick={() => void start()}>
          <Camera className="h-4 w-4" /> Scan {memberWordLabel} ID card with camera</button>
      : <button type="button" className={btnSecondary} onClick={() => void stop()}>Stop camera</button>}
    <div id={elementId} className={scanning ? 'max-w-sm overflow-hidden rounded-md border border-line' : 'hidden'} />
    <div className="flex flex-wrap items-end gap-2">
      <Field label="Or paste card code">
        <input className={inputCls} value={pasted} onChange={(e) => setPasted(e.target.value)}
          placeholder="Paste the QR code text from the ID card" />
      </Field>
      <button type="button" className={btnSecondary} disabled={!pasted.trim()}
        onClick={() => { onScan(pasted.trim()); setPasted(''); }}>Use pasted code</button>
    </div>
  </div>;
}

export function SessionLive() {
  const { sessionId = '' } = useParams(); const { organisation } = useAuth();
  const [data, setData] = useState<any>(null); const [code, setCode] = useState(''); const [rotates, setRotates] = useState(30);
  const [error, setError] = useState<unknown>(null);
  const [manualMember, setManualMember] = useState('');
  const [manualMode, setManualMode] = useState<'scan' | 'select'>('scan');
  const [scannedCard, setScannedCard] = useState('');
  const [reasonPreset, setReasonPreset] = useState(''); const [reasonDetail, setReasonDetail] = useState('');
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
      const body = { sessionId, reasonPreset, reasonDetail };
      const res = manualMode === 'scan'
        ? await api.manualScan({ ...body, qrPayload: scannedCard })
        : await api.manualAttendance({ ...body, memberId: manualMember });
      toast.success(`${res.member?.name ?? 'Student'} marked present (${manualMode === 'scan' ? 'card scanned' : 'manual bypass'} — recorded manual with reason)`);
      setManualMember(''); setScannedCard(''); setReasonPreset(''); setReasonDetail(''); await load();
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Manual sign-in failed'); }
  };
  return <div className="space-y-5">
    <ErrorBox error={error} />
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-black uppercase tracking-widest text-ink-secondary">{session?.is_active ? 'Live session · updates every 4 seconds' : 'Ended session report'}</p>
      <h1 className="text-3xl font-black">{session?.title || session?.course_name}</h1>
      <p className="text-ink-secondary">{session?.course_name} · started {fmtDateTime(session?.start_time)} · radius {session?.radius_m ?? 300} m</p></div>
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
          <div className="rounded-md border bg-surface p-3"><QRCodeSVG value={qrValue} size={240} /></div>
          <p className="font-mono text-4xl font-black tracking-[0.35em]">{code}</p>
          <p className="break-all text-center text-xs text-ink-secondary">Session ID: {sessionId}</p>
        </div>
      </Card> : <Card title="Session closed"><p className="text-sm text-ink-secondary">Ended {fmtDateTime(session?.end_time)}. Attendance below is the final record; flagged items can still be reviewed.</p></Card>}
      <div className="space-y-5">
        <Card title="Live sign-ins" subtitle="Flagged attempts need your decision">
          {attendance.length ? <div className="space-y-2">{[...attendance].reverse().map((a) => (
            <div key={a.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-line px-3 py-2">
              <div><p className="text-sm"><strong>{a.member_name}</strong> <span className="text-ink-secondary">{a.external_id}</span></p>
              <p className="text-xs text-ink-secondary">{fmtDateTime(a.timestamp)}{a.distance_m != null ? ` · ${Math.round(a.distance_m)} m` : ''} · risk {a.risk_score ?? 0}</p>
              <Reasons reasons={a.reasons} />{a.override_reason && <p className="text-xs text-ink-secondary">Reason: {a.override_reason}</p>}</div>
              <div className="flex items-center gap-2"><StatusBadge status={a.status} /><FlagActions record={a} onDone={load} /></div>
            </div>))}</div> : <Empty text="No sign-ins yet. Students scan the QR or enter the code." />}
        </Card>
        <Card title="Mark present — card scan or manual bypass"
          subtitle="Three ways to be marked present: student checks in on their own device, you scan their ID card, or you bypass manually. Card scan and bypass need a stated reason and are recorded manual — never silently verified.">
          <div className="mb-3 flex gap-2" role="tablist" aria-label="Manual marking method">
            <button type="button" role="tab" aria-selected={manualMode === 'scan'}
              className={manualMode === 'scan' ? btnPrimary : btnSecondary}
              onClick={() => setManualMode('scan')}>Scan student ID card</button>
            <button type="button" role="tab" aria-selected={manualMode === 'select'}
              className={manualMode === 'select' ? btnPrimary : btnSecondary}
              onClick={() => setManualMode('select')}>Manual bypass (select student)</button>
          </div>
          <form onSubmit={manual} className="space-y-3">
            {manualMode === 'scan' ? <>
              <CardScanner memberWordLabel="student" onScan={(payload) => {
                setScannedCard(payload);
                try {
                  const card = JSON.parse(payload);
                  const found = enrolled.find((m) => m.id === card.memberId);
                  toast.success(found ? `Card scanned: ${found.name} (${found.external_id}). State the reason, then record.` : 'Card scanned. State the reason, then record.');
                } catch { toast.error('That QR code is not an Attendix student ID card'); setScannedCard(''); }
              }} />
              {scannedCard && <p className="text-sm text-ink-secondary">Card ready — confirm you physically saw the student, state the reason below, then record.</p>}
            </> : <Field label="Student"><select required className={inputCls} value={manualMember} onChange={(e) => setManualMember(e.target.value)}>
              <option value="">Select enrolled student</option>{enrolled.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.external_id}</option>)}
            </select></Field>}
            <div className="grid gap-3 sm:grid-cols-2">
              <ReasonFields preset={reasonPreset} setPreset={setReasonPreset} detail={reasonDetail} setDetail={setReasonDetail} />
            </div>
            <button className={btnPrimary} disabled={manualMode === 'scan' && !scannedCard}>
              <ScanLine className="h-4 w-4" /> Mark present</button>
          </form>
        </Card>
        <Card title={`Absent (${absent.length})`}>
          {absent.length ? <p className="text-sm text-ink-secondary">{absent.map((m) => `${m.name} (${m.external_id})`).join(', ')}</p> : <Empty text="Every enrolled student has a sign-in attempt." />}
        </Card>
      </div>
    </div>
  </div>;
}

export function CompanyBoard() {
  const [manual, setManual] = useState({ memberId: '', teamId: '', kind: 'clock_in', reasonPreset: '', reasonDetail: '' });
  const [manualMode, setManualMode] = useState<'scan' | 'select'>('scan');
  const [scannedCard, setScannedCard] = useState('');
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
  const checkIns = attendance.filter((a) => a.kind === 'clock_in');
  const byMember = new Map<string, AttendanceRecord>();
  [...checkIns].reverse().forEach((a) => byMember.set(a.member_id, a));
  const present = members.filter((m) => ['present', 'verified', 'manual'].includes(byMember.get(m.id)?.status ?? ''));
  const late = members.filter((m) => byMember.get(m.id)?.status === 'late');
  const flagged = attendance.filter((a) => a.status === 'flagged');
  const absent = members.filter((m) => !byMember.has(m.id));
  const list = (title: string, rows: Member[]) => <Card title={`${title} (${rows.length})`}>
    {rows.length ? <div className="space-y-2">{rows.map((m) => { const a = byMember.get(m.id); return (
      <div key={m.id} className="flex items-center justify-between rounded-xl border border-line px-3 py-2">
        <span className="text-sm"><strong>{m.name}</strong> <span className="text-ink-secondary">{m.external_id}</span>{a && <><br /><span className="text-xs text-ink-secondary">{a.team_name ?? ''} · {fmtDateTime(a.timestamp)}</span></>}</span>
        {a ? <StatusBadge status={a.status} /> : <StatusBadge status="absent" />}
      </div>); })}</div> : <Empty text="Nobody here right now." />}
  </Card>;
  return <div className="space-y-5">
    <div><h1 className="text-3xl font-black">Live board</h1><p className="text-ink-secondary">Today · updates every 4 seconds · {teams.length} teams/shifts</p></div>
    <ErrorBox error={error} />
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label="Present" value={present.length} /><Stat label="Late" value={late.length} />
      <Stat label="Absent / not in" value={absent.length} /><Stat label="Flagged" value={flagged.length} />
    </div>
    <div className="grid gap-5 lg:grid-cols-3">{list('Present', present)}{list('Late', late)}{list('Absent / not checked in', absent)}</div>
    <Card title="Mark present — card scan or manual bypass"
      subtitle="Employee checks in on their own device, you scan their ID card, or you bypass manually. Card scan and bypass need a stated reason and are recorded manual — never silently verified.">
      <div className="mb-3 flex gap-2" role="tablist" aria-label="Manual marking method">
        <button type="button" role="tab" aria-selected={manualMode === 'scan'}
          className={manualMode === 'scan' ? btnPrimary : btnSecondary}
          onClick={() => setManualMode('scan')}>Scan employee ID card</button>
        <button type="button" role="tab" aria-selected={manualMode === 'select'}
          className={manualMode === 'select' ? btnPrimary : btnSecondary}
          onClick={() => setManualMode('select')}>Manual bypass (select employee)</button>
      </div>
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        try {
          const res = manualMode === 'scan'
            ? await api.manualCheckInScan({ qrPayload: scannedCard, teamId: manual.teamId, kind: manual.kind, reasonPreset: manual.reasonPreset, reasonDetail: manual.reasonDetail })
            : await api.manualCheckIn(manual);
          toast.success(`${res.member?.name ?? 'Employee'} manual ${manual.kind === 'clock_in' ? 'check-in' : 'check-out'} recorded (${manualMode === 'scan' ? 'card scanned' : 'bypass'} — manual with reason)`);
          setManual({ memberId: '', teamId: '', kind: 'clock_in', reasonPreset: '', reasonDetail: '' });
          setScannedCard('');
          await load();
        } catch (err) { toast.error(err instanceof Error ? err.message : 'Manual check-in failed'); }
      }}>
        {manualMode === 'scan' ? <>
          <CardScanner memberWordLabel="employee" onScan={(payload) => {
            setScannedCard(payload);
            try {
              const card = JSON.parse(payload);
              const found = members.find((m) => m.id === card.memberId);
              toast.success(found ? `Card scanned: ${found.name} (${found.external_id}). Choose team, state the reason, then record.` : 'Card scanned. Choose team, state the reason, then record.');
            } catch { toast.error('That QR code is not an Attendix employee ID card'); setScannedCard(''); }
          }} />
          {scannedCard && <p className="text-sm text-ink-secondary">Card ready — confirm you physically saw the employee.</p>}
        </> : <Field label="Employee"><select required className={inputCls} value={manual.memberId} onChange={(e) => setManual({ ...manual, memberId: e.target.value })}>
          <option value="">Select employee</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.external_id}</option>)}</select></Field>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Team / shift"><select required className={inputCls} value={manual.teamId} onChange={(e) => setManual({ ...manual, teamId: e.target.value })}>
            <option value="">Select team</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
          <Field label="Action"><select className={inputCls} value={manual.kind} onChange={(e) => setManual({ ...manual, kind: e.target.value })}>
            <option value="clock_in">Check in</option><option value="clock_out">Check out</option></select></Field>
          <ReasonFields preset={manual.reasonPreset} setPreset={(v) => setManual({ ...manual, reasonPreset: v })}
            detail={manual.reasonDetail} setDetail={(v) => setManual({ ...manual, reasonDetail: v })} />
        </div>
        <button className={btnPrimary} disabled={manualMode === 'scan' && !scannedCard}>
          <ScanLine className="h-4 w-4" /> Mark present</button>
      </form>
    </Card>
    <Card title="Flagged check-in events" subtitle="Review with evidence; accept or reject with a note">
      {flagged.length ? <div className="space-y-2">{flagged.map((a) => (
        <div key={a.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-late bg-late-bg px-3 py-2">
          <div><p className="text-sm"><strong>{a.member_name}</strong> · {kindLabel(a.kind)} · {fmtDateTime(a.timestamp)}</p><Reasons reasons={a.reasons} /></div>
          <FlagActions record={a} onDone={load} />
        </div>))}</div> : <Empty text="No flagged check-in events today." />}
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
      <div><h1 className="text-3xl font-black">Attendance history</h1><p className="text-ink-secondary">Every attempt, including blocked evidence rows.</p></div>
      <a className={btnPrimary} href={api.attendanceCsvUrl}><Download className="h-4 w-4" /> Export CSV</a>
    </div>
    <ErrorBox error={error} />
    <Card>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Search"><input className={inputCls} value={filters.search} onChange={(e) => set('search', e.target.value)} placeholder="Name / ID" /></Field>
        <Field label="Status"><select className={inputCls} value={filters.status} onChange={(e) => set('status', e.target.value)}>
          <option value="">All</option><option>verified</option><option>present</option><option>late</option><option>flagged</option><option>blocked</option><option>manual</option></select></Field>
        <Field label="Kind"><select className={inputCls} value={filters.kind} onChange={(e) => set('kind', e.target.value)}>
          <option value="">All</option>{institution ? <option value="session">Session</option> : <><option value="clock_in">Check in</option><option value="clock_out">Check out</option></>}</select></Field>
        <Field label="From"><input type="date" className={inputCls} value={filters.from} onChange={(e) => set('from', e.target.value)} /></Field>
        <Field label="To"><input type="date" className={inputCls} value={filters.to} onChange={(e) => set('to', e.target.value)} /></Field>
      </div>
    </Card>
    <Card title={`Records (${rows.length})`}>
      {loading ? <Loading /> : rows.length ? <div className="overflow-x-auto"><table className="w-full min-w-[860px] text-left text-sm">
        <thead><tr className="border-b text-xs uppercase text-ink-secondary"><th className="py-2">Member</th><th>When</th><th>{institution ? 'Course' : 'Team'}</th><th>Kind</th><th>Status</th><th>Distance</th><th>Risk</th><th></th></tr></thead>
        <tbody>{rows.map((a) => <tr key={a.id} className="border-b border-line align-top">
          <td className="py-2.5"><strong>{a.member_name}</strong><br /><span className="font-mono text-xs text-ink-secondary">{a.external_id}</span><Reasons reasons={a.reasons} /></td>
          <td>{fmtDateTime(a.timestamp)}</td><td>{a.course_name ?? a.team_name ?? '—'}</td><td className="capitalize">{kindLabel(a.kind)}</td>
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
        <div><h1 className="text-3xl font-black">Course attendance</h1><p className="text-ink-secondary">Attendance percentage per student per registered course. Below 75% is highlighted for eligibility review.</p></div>
        <a className={btnPrimary} href={api.attendanceCsvUrl}><Download className="h-4 w-4" /> Export attendance CSV</a>
      </div>
      <ErrorBox error={course.error} />
      <Card>{course.loading ? <Loading /> : rows.length ? <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm">
        <thead><tr className="border-b text-xs uppercase text-ink-secondary"><th className="py-2">Course</th><th>Student</th><th>Matric</th><th>Attended</th><th>Sessions</th><th>Percentage</th></tr></thead>
        <tbody>{rows.map((r: any, i: number) => { const pct = r.total_sessions ? Math.round((r.attended_sessions / r.total_sessions) * 100) : 0; return (
          <tr key={i} className="border-b border-line"><td className="py-2.5 font-bold">{r.course_name}</td><td>{r.name}</td><td className="font-mono">{r.external_id}</td>
          <td>{r.attended_sessions}</td><td>{r.total_sessions}</td>
          <td><span className={`rounded-full px-2 py-1 text-xs font-black ${pct >= 75 ? 'bg-present-bg text-present-text' : 'bg-late-bg text-late-text'}`}>{pct}%</span></td></tr>); })}</tbody>
      </table></div> : <Empty text="No enrollments yet. Add courses and register students to see percentages." />}</Card>
      <InsightsPanel compact />
    </div>;
  }
  const rows = monthly.data?.summary ?? [];
  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-3xl font-black">Monthly payroll summary</h1><p className="text-ink-secondary">Present, late and flagged days per employee for the selected month.</p></div>
      <div className="flex gap-2"><input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} />
      <a className={btnPrimary} href={api.monthlyCsvUrl(month)}><Download className="h-4 w-4" /> Export CSV</a></div>
    </div>
    <ErrorBox error={monthly.error} />
    <Card>{monthly.loading ? <Loading /> : rows.length ? <div className="overflow-x-auto"><table className="w-full min-w-[820px] text-left text-sm">
      <thead><tr className="border-b text-xs uppercase text-ink-secondary"><th className="py-2">Employee</th><th>Staff ID</th><th>Unit</th><th>Present</th><th>Late</th><th>Flagged</th><th>Check-outs</th><th>First in</th><th>Last out</th></tr></thead>
      <tbody>{rows.map((r: any) => <tr key={r.member_id} className="border-b border-line">
        <td className="py-2.5 font-bold">{r.name}</td><td className="font-mono">{r.external_id}</td><td>{r.department_name ?? '—'}</td>
        <td>{r.present_days ?? 0}</td><td>{r.late_days ?? 0}</td><td>{r.flagged_days ?? 0}</td><td>{r.check_outs ?? 0}</td>
        <td>{fmtDateTime(r.first_check_in)}</td><td>{fmtDateTime(r.last_check_out)}</td></tr>)}</tbody>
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
  'enrollment.registered': 'Courses registered by student',
  'enrollment.carryover_added': 'Carryover / borrowed course added',
  'enrollment.dropped': 'Course dropped',
  'enrollment.dropped_all': 'All courses dropped',
  'enrollment.added': 'Course(s) assigned',
  'member.deleted': 'Member deleted',
  'member.passkey_enrolled': 'Passkey enrolled',
  'team_member.added': 'Team assignment added',
  'team_member.updated': 'Team assignment updated',
  'member.bulk_imported': 'Bulk member upload (CSV)',
  'auth.password_changed': 'Password changed',
  'organisation.updated': 'Organisation settings updated',
  'department.updated': 'Department / unit updated',
  'session.started': 'Session started',
  'session.ended': 'Session ended',
  'attendance.checkin': 'Student check-in',
  'attendance.clock': 'Staff check-in / out',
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
    parts.push(`${label}: ${key === 'kind' ? kindLabel(value) : value}`);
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
      <p className="text-ink-secondary">Read-only record of who did what: sign-ins, registrations, sessions, attendance decisions, changes, exports and dismissals.</p></div>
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
        <option value="team_member.">Team assignments</option>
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
      <div key={a.id} className="rounded-xl border border-line px-3 py-2.5 text-sm">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <strong>{auditLabel(a.action)}</strong>
          <span className="text-xs text-ink-secondary">{fmtDateTime(a.created_at)}</span>
        </div>
        <p className="text-xs text-ink-secondary">
          By <strong className="text-ink">{a.actor_name ?? 'System / member'}</strong>
          {a.actor_role ? ` (${a.actor_role})` : ''} · {String(a.entity_type ?? '').replace(/_/g, ' ')}
        </p>
        {auditDetails(a.details) && <p className="mt-1 break-words text-xs text-ink-secondary">{auditDetails(a.details)}</p>}
      </div>))}</div> : <Empty text={category || search
        ? 'No audit entries match this filter. Clear the filter or search to see everything.'
        : 'No audit entries yet. Sign-ins, registrations, sessions, attendance decisions, record changes, exports and insight dismissals will be recorded here automatically.'} />}</Card>
  </div>;
}

export function Settings() {
  const { organisation, user, refresh } = useAuth();
  const institution = organisation?.type === 'institution';
  const [orgForm, setOrgForm] = useState({ name: organisation?.name ?? '', radiusM: String(organisation?.radius_m ?? 300), latitude: '', longitude: '' });
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setOrgForm((f) => ({ ...f, name: organisation?.name ?? '', radiusM: String(organisation?.radius_m ?? 300) }));
  }, [organisation?.name, organisation?.radius_m]);
  const saveOrg = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      await api.updateOrganisation({
        name: orgForm.name.trim(), radiusM: Number(orgForm.radiusM),
        ...(orgForm.latitude ? { latitude: Number(orgForm.latitude) } : {}),
        ...(orgForm.longitude ? { longitude: Number(orgForm.longitude) } : {}),
      });
      await refresh();
      toast.success('Organisation settings saved');
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Save failed'); }
    finally { setBusy(false); }
  };
  const changePw = async (e: FormEvent) => {
    e.preventDefault();
    if (pw.next !== pw.confirm) { toast.error('New password and confirmation do not match'); return; }
    setBusy(true);
    try {
      await api.changePassword(pw.current, pw.next);
      setPw({ current: '', next: '', confirm: '' });
      toast.success('Password changed. Use the new password at next sign-in.');
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Password change failed'); }
    finally { setBusy(false); }
  };
  return <div className="space-y-5">
    <div><h1 className="text-3xl font-black">Settings</h1>
    <p className="text-ink-secondary">{organisation?.name} · {institution ? 'Institution' : 'Company / parastatal'} interface</p></div>
    <div className="grid gap-5 lg:grid-cols-2">
      <Card title="Your account">
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between gap-3 border-b border-line pb-2"><dt className="text-ink-secondary">Name</dt><dd className="font-bold">{user?.name}</dd></div>
          <div className="flex justify-between gap-3 border-b border-line pb-2"><dt className="text-ink-secondary">Role</dt><dd className="font-bold capitalize">{user?.role}</dd></div>
          <div className="flex justify-between gap-3 border-b border-line pb-2"><dt className="text-ink-secondary">Organisation invite code</dt>
            <dd className="flex items-center gap-2"><strong className="font-mono">{organisation?.invite_code ?? '—'}</strong>
            {organisation?.invite_code && <button type="button" className={btnSecondary}
              onClick={() => { void navigator.clipboard?.writeText(organisation.invite_code!); toast.success('Invite code copied'); }}>Copy</button>}</dd></div>
          {institution && organisation?.profile_code && <div className="flex justify-between gap-3 border-b border-line pb-2">
            <dt className="text-ink-secondary">{organisation.profile_regulator} profile code</dt>
            <dd className="font-mono font-bold">{organisation.profile_code}</dd></div>}
          <div className="flex justify-between gap-3"><dt className="text-ink-secondary">Geofence radius</dt><dd className="font-bold">{organisation?.radius_m ?? 300} metres</dd></div>
        </dl>
        <form onSubmit={changePw} className="mt-5 space-y-3 border-t border-line pt-4">
          <p className="text-sm font-black">Change password</p>
          <Field label="Current password"><input required type="password" className={inputCls} value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
          <Field label="New password (8+ characters)"><input required type="password" minLength={8} className={inputCls} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
          <Field label="Confirm new password"><input required type="password" minLength={8} className={inputCls} value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></Field>
          <button className={btnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
        </form>
      </Card>
      <Card title="Organisation" subtitle={user?.role === 'admin' ? 'Admin only. Changes apply to new sessions and check-ins.' : 'Only admins can change organisation settings.'}>
        {user?.role === 'admin' ? <form onSubmit={saveOrg} className="space-y-3">
          <Field label="Organisation name"><input required className={inputCls} value={orgForm.name} onChange={(e) => setOrgForm({ ...orgForm, name: e.target.value })} /></Field>
          <Field label="Geofence radius (metres)"><input required type="number" min="50" max="5000" className={inputCls} value={orgForm.radiusM} onChange={(e) => setOrgForm({ ...orgForm, radiusM: e.target.value })} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Main latitude (optional)"><input className={inputCls} value={orgForm.latitude} onChange={(e) => setOrgForm({ ...orgForm, latitude: e.target.value })} placeholder={organisation?.latitude != null ? String(organisation.latitude) : 'Not set'} /></Field>
            <Field label="Main longitude (optional)"><input className={inputCls} value={orgForm.longitude} onChange={(e) => setOrgForm({ ...orgForm, longitude: e.target.value })} placeholder={organisation?.longitude != null ? String(organisation.longitude) : 'Not set'} /></Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnSecondary} onClick={async () => {
              try { const fix = await getLocation(); setOrgForm((f) => ({ ...f, latitude: String(fix.latitude), longitude: String(fix.longitude) })); toast.success('Location captured — save to apply'); }
              catch (err) { toast.error(err instanceof Error ? err.message : 'Location failed'); }
            }}><MapPin className="h-4 w-4" /> Use my location</button>
            <button className={btnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Save organisation settings'}</button>
          </div>
        </form> : <Empty text="Ask your organisation admin to change the name, geofence or main location." />}
      </Card>
    </div>
  </div>;
}

/** Important menu items per interface, in workflow order. */
export const staffNav = (institution: boolean) => [
  { to: '/app', label: 'Dashboard', icon: LayoutDashboard, end: true },
  institution
    ? { to: '/app/members', label: 'Student Register', icon: Users }
    : { to: '/app/members', label: 'Employees', icon: Users },
  institution
    ? { to: '/app/courses', label: 'Courses', icon: GraduationCap }
    : { to: '/app/teams', label: 'Teams & shifts', icon: CalendarClock },
  institution
    ? { to: '/app/sessions', label: 'Sessions', icon: Play }
    : { to: '/app/board', label: 'Live board', icon: ClipboardList },
  { to: '/app/history?status=flagged', label: 'Flag review', icon: Flag },
  { to: '/app/history', label: 'History', icon: ClipboardList },
  { to: '/app/reports', label: institution ? 'Course reports' : 'Payroll summary', icon: Download },
  { to: '/app/insights', label: 'Insights', icon: Sparkles },
  { to: '/app/analysis', label: 'Analysis', icon: BarChart3 },
  { to: '/app/structure', label: institution ? 'Departments & staff' : 'Units & staff', icon: Building2 },
  { to: '/app/audit', label: 'Audit log', icon: ShieldCheck },
  { to: '/app/settings', label: 'Settings', icon: SettingsIcon },
];
