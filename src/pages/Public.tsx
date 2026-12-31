import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { toast } from 'sonner';
import {
  BookOpen, Building2, Camera, CheckCircle2, Fingerprint, GraduationCap, IdCard,
  LogIn, MapPin, ScanLine, ShieldCheck, Sparkles, UserPlus,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import {
  loadInstitutionIndex, loadDepartments, loadCurriculum, searchInstitutions,
  levelsForProgramme, sessionOptions, curriculumCourses, courseDisplayLabel,
  findInstitutionByProfileCode, profileCodeOf,
} from '@/lib/institutions';
import type { InstitutionOption, ProgrammeOption } from '@/lib/institutions';
import { useAuth } from '@/lib/auth';
import { createPasskey, deviceSignal, fmtDateTime, getLocation, getPasskeyAssertion, haversineMeters, passkeySupported } from '@/lib/device';
import { btnDanger, btnPrimary, btnSecondary, Card, Empty, ErrorBox, Field, inputCls, kindLabel, Loading, Reasons, StatusBadge } from '@/components/common';
import type { Course, Member, Organisation, Team } from '@/lib/types';
import { Avatar, OrgLogo } from '@/components/profile-picture';

export function Home() {
  const { user, organisation } = useAuth();
  return (
    <div className="space-y-8">
      <section className="border-b border-line pb-10 pt-8">
        <h1 className="max-w-3xl text-4xl font-bold leading-tight tracking-tight text-ink sm:text-5xl">
          Attendance verified by person, place and time.
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-ink-secondary">
          Students and staff sign in with the fingerprint or face passkey on their own phone, inside a 300-metre geofence, with rotating QR session codes. Artificial Intelligence flags possible proxy patterns for human review. Institution data comes from NBTE and NUC records.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          {user ? <Link className={btnPrimary} to="/app">Open {organisation?.name ?? 'dashboard'}</Link>
            : <><Link className={btnPrimary} to="/setup?type=institution"><GraduationCap className="h-4 w-4" /> Register your institution</Link>
              <Link className={btnSecondary} to="/register?type=institution">Student registration</Link>
              <Link className={btnSecondary} to="/check-in">Student check-in</Link></>}
        </div>
        {!user && <p className="mt-4 text-sm text-ink-secondary">Company or parastatal? <Link className="font-semibold text-brand hover:text-brand-hover" to="/setup?type=company">Register your organisation</Link> · <Link className="font-semibold text-brand hover:text-brand-hover" to="/login">Staff sign in</Link></p>}
      </section>
      <section className="grid gap-4 md:grid-cols-2">
        <Card title="For institutions" subtitle="Polytechnics, universities, schools and training centres">
          <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-md bg-canvas"><GraduationCap className="h-6 w-6 text-ink-secondary" /></span>
          <ul className="space-y-2 text-sm text-ink-secondary">
            <li>• Departments, programmes, levels and course registration</li>
            <li>• Lecturer starts a course session; rotating QR + 6-digit code</li>
            <li>• Only registered students can sign in, inside 300 metres</li>
            <li>• Live board, flag review, attendance percentage and CSV reports</li>
          </ul>
          <div className="mt-5 flex flex-wrap gap-2">
            <Link className={btnPrimary} to="/setup?type=institution"><GraduationCap className="h-4 w-4" /> Institution sign-up</Link>
            <Link className={btnSecondary} to="/register?type=institution"><UserPlus className="h-4 w-4" /> Student registration</Link>
            <Link className={btnSecondary} to="/check-in"><ScanLine className="h-4 w-4" /> Student check-in</Link>
            <Link className={btnSecondary} to="/member/id"><IdCard className="h-4 w-4" /> Digital ID</Link>
          </div>
          <p className="mt-3 text-xs text-ink-secondary">Institutions sign up by searching their name or entering their NBTE/NUC profile code, then verify their .edu.ng institution email.</p>
        </Card>
        <Card title="For companies & parastatals" subtitle="Private sector, government agencies, churches and establishments">
          <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-md bg-canvas"><Building2 className="h-6 w-6 text-ink-secondary" /></span>
          <ul className="space-y-2 text-sm text-ink-secondary">
            <li>• Departments/units, teams and shifts with grace minutes</li>
            <li>• Staff check in/out with passkey inside the workplace geofence</li>
            <li>• Late marking and a live present / late / absent board</li>
            <li>• Monthly payroll-ready summary with CSV export</li>
          </ul>
          <div className="mt-5 flex flex-wrap gap-2">
            <Link className={btnPrimary} to="/setup?type=company"><Building2 className="h-4 w-4" /> Register your organisation</Link>
            <Link className={btnSecondary} to="/register?type=company"><UserPlus className="h-4 w-4" /> Staff registration</Link>
            <Link className={btnSecondary} to="/check-in?type=staff"><ScanLine className="h-4 w-4" /> Staff check in / out</Link>
            <Link className={btnSecondary} to="/member/id"><IdCard className="h-4 w-4" /> Staff ID</Link>
          </div>
        </Card>
      </section>
      <section className="grid gap-x-8 gap-y-6 border-t border-line pt-8 sm:grid-cols-3">
        {[
          [Fingerprint, 'Passkey identity', 'Fingerprint/face verification stays on the member phone. The server stores only a public key.'],
          [MapPin, '300-metre geofence', 'Sign-in is blocked outside the venue area, with the distance shown in plain language.'],
          [Sparkles, 'Artificial Intelligence insights', 'Same-device, proxy-pair and behaviour patterns are flagged with evidence. Humans decide — never automatic punishment.'],
        ].map(([Icon, title, text]: any) => (
          <div key={title} className="rounded-lg border border-line bg-surface p-6 text-center shadow-none transition hover:">
            <Icon className="h-5 w-5 text-ink-secondary" /><h3 className="mt-2 text-base font-bold text-ink">{title}</h3><p className="mt-1 text-sm text-ink-secondary">{text}</p>
          </div>
        ))}
      </section>
    </div>
  );
}

export function Setup() {
  const { setup } = useAuth(); const navigate = useNavigate();
  const [params] = useSearchParams();
  const [type, setType] = useState<'institution' | 'company'>(params.get('type') === 'company' ? 'company' : 'institution');
  const [form, setForm] = useState({ name: '', adminName: '', email: '', password: '', latitude: '', longitude: '' });
  const [error, setError] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  // Institution profile-code flow: enter code -> institution name shows.
  const [regulator, setRegulator] = useState<'NBTE' | 'NUC'>('NBTE');
  const [profileCode, setProfileCode] = useState('');
  const [institution, setInstitution] = useState<InstitutionOption | null>(null);
  const [alreadyRegistered, setAlreadyRegistered] = useState(false);
  const [instIndex, setInstIndex] = useState<InstitutionOption[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [verifying, setVerifying] = useState(false);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  useEffect(() => { loadInstitutionIndex().then(({ institutions }) => setInstIndex(institutions)).catch(() => {}); }, []);
  const searchResults = useMemo(() => searchInstitutions(instIndex, searchQuery, 12), [instIndex, searchQuery]);
  const verifyInstitution = async (inst: InstitutionOption | null, code: string) => {
    setInstitution(inst); setAlreadyRegistered(false);
    if (!inst) { setError(new Error('Profile code not found in the NBTE/NUC institution database. Check the code, or search by institution name below to find it.')); return; }
    setError(null); setVerifying(true);
    try {
      const r = await api.resolveInstitution(inst.regulator, profileCodeOf(inst));
      setAlreadyRegistered(r.registered);
      if (r.registered) setError(new Error(`${inst.n} already has an Attendix account. One institution, one account — sign in as its admin instead of creating a duplicate.`));
    } catch { /* resolution check is advisory; server enforces duplicates */ }
    finally { setVerifying(false); }
    void code;
  };
  const verifyByCode = () => {
    const inst = findInstitutionByProfileCode(instIndex, regulator, profileCode) as InstitutionOption | null;
    void verifyInstitution(inst, profileCode);
  };
  const pickFromSearch = (inst: InstitutionOption) => {
    setRegulator(inst.regulator); setProfileCode(profileCodeOf(inst)); setSearchQuery('');
    void verifyInstitution(inst, profileCodeOf(inst));
  };
  const useMyLocation = async () => {
    try { const fix = await getLocation(); setForm((f) => ({ ...f, latitude: String(fix.latitude), longitude: String(fix.longitude) })); toast.success('Main location captured'); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Location failed'); }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (type === 'institution' && !institution) { setError(new Error('Search by institution name or enter your profile code and verify it first — your institution name will show before you proceed.')); return; }
    if (type === 'institution' && alreadyRegistered) { setError(new Error('This institution already has an Attendix account. Sign in as its admin.')); return; }
    if (type === 'institution' && !/^[^\s@]+@([a-z0-9-]+\.)+edu\.ng$/i.test(form.email.trim())) {
      setError(new Error('Institution sign-up requires your institution email address ending in .edu.ng (for example admin@yourinstitution.edu.ng).')); return;
    }
    setBusy(true); setError(null);
    try {
      const r = await setup({
        name: type === 'institution' ? institution!.n : form.name, type, radiusM: 300,
        latitude: form.latitude ? Number(form.latitude) : undefined,
        longitude: form.longitude ? Number(form.longitude) : undefined,
        ...(type === 'institution' && institution ? {
          profileCode: profileCodeOf(institution), profileRegulator: institution.regulator,
          institutionName: institution.n, institutionType: institution.t,
          institutionState: institution.s, institutionOwnership: institution.o,
        } : {}),
        admin: { name: form.adminName, email: form.email, password: form.password },
      });
      if (r.emailVerification?.required) {
        toast.success('Institution account created. Verify your .edu.ng email to continue.');
        navigate(`/verify-email?email=${encodeURIComponent(r.emailVerification.email)}&delivery=${encodeURIComponent(r.emailVerification.delivery)}`);
        return;
      }
      toast.success(`Organisation created. Invite code: ${r.organisation.invite_code ?? ''}`);
      navigate('/app');
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div><h1 className="text-3xl font-black">Set up your organisation</h1><p className="mt-1 text-ink-secondary">Choose the interface once. Terminology, dashboard and reports switch automatically.</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        {([['institution', GraduationCap, 'Institution', 'Departments, courses, lecturers, students, matric numbers'],
           ['company', Building2, 'Company / Parastatal', 'Units, teams, shifts, managers, staff IDs, payroll summary']] as const).map(([value, Icon, title, text]) => (
          <button key={value} type="button" onClick={() => setType(value)}
            className={`rounded-md border p-5 text-left ${type === value ? 'border-brand bg-brand-soft' : 'border-line bg-surface'}`}>
            <Icon className="h-8 w-8 text-ink-secondary" /><p className="mt-2 font-black">{title}</p><p className="mt-1 text-sm text-ink-secondary">{text}</p>
          </button>
        ))}
      </div>
      <Card>
        <form onSubmit={submit} className="space-y-4">
          <ErrorBox error={error} />
          {type === 'institution' ? <>
            <div>
              <p className="text-sm font-black">1. Find your institution — search by name or profile code</p>
              <p className="mt-1 text-xs text-ink-secondary">Search by institution name, or enter your NBTE/NUC profile code (e.g. Federal Polytechnic, Ukana is NBTE 100253). Selecting your institution fills in its profile code. One institution, one Attendix account; duplicates are not created.</p>
              <div className="mt-3">
                <Field label="Search by institution name">
                  <input className={inputCls} value={searchQuery} placeholder="Type your institution name… e.g. Federal Polytechnic Ukana"
                    onChange={(e) => setSearchQuery(e.target.value)} />
                </Field>
                {searchQuery.trim().length >= 2 && <div className="mt-2 max-h-56 space-y-1 overflow-y-auto">
                  {searchResults.length ? searchResults.map((inst) => (
                    <button key={`${inst.regulator}-${inst.id}`} type="button" onClick={() => pickFromSearch(inst)}
                      className="block w-full rounded-xl border border-line px-3 py-2 text-left text-sm hover:border-brand hover:bg-brand-soft">
                      <strong>{inst.n}</strong><br />
                      <span className="text-ink-secondary">{inst.t} · {inst.o}{inst.s ? ` · ${inst.s}` : ''} · {inst.regulator} code {profileCodeOf(inst)}</span>
                    </button>)) : <Empty text="No institution matches that search. Check the spelling, or enter the profile code below." />}
                </div>}
              </div>
              <p className="mt-4 text-xs font-bold text-ink-secondary">OR ENTER PROFILE CODE</p>
              <div className="mt-2 flex gap-2">
                <select className="rounded-xl border border-line px-2 text-sm font-bold" value={regulator}
                  onChange={(e) => { setRegulator(e.target.value as 'NBTE' | 'NUC'); setInstitution(null); }}>
                  <option value="NBTE">NBTE</option><option value="NUC">NUC</option>
                </select>
                <input className={inputCls} value={profileCode} placeholder={regulator === 'NBTE' ? 'NBTE profile code e.g. 100253' : 'NUC university code'}
                  onChange={(e) => { setProfileCode(e.target.value); setInstitution(null); setAlreadyRegistered(false); }} />
                <button type="button" className={btnPrimary} disabled={verifying || !instIndex.length} onClick={verifyByCode}>{verifying ? 'Checking…' : 'Verify'}</button>
              </div>
              {institution && <p className="mt-3 flex items-center gap-2 rounded-xl bg-brand-soft px-4 py-3 text-sm font-bold text-brand-hover">
                <CheckCircle2 className="h-5 w-5 shrink-0" />
                <span>{institution.n}<br /><span className="font-normal text-ink-secondary">{institution.t} · {institution.o}{institution.s ? ` · ${institution.s}` : ''} · {institution.regulator} profile code {profileCodeOf(institution)}{institution.c ? ` · ${institution.c} approved programmes` : ''}</span></span>
              </p>}
            </div>
            <p className="text-sm font-black">2. Admin account</p>
          </> : (
            <Field label="Organisation name"><input required className={inputCls} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Example Ministry / Company" /></Field>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Admin full name"><input required className={inputCls} value={form.adminName} onChange={(e) => set('adminName', e.target.value)} /></Field>
            <Field label={type === 'institution' ? 'Institution email (.edu.ng)' : 'Admin email'}>
              <input required type="email" className={inputCls} value={form.email}
                placeholder={type === 'institution' ? 'admin@yourinstitution.edu.ng' : 'admin@company.com'}
                onChange={(e) => set('email', e.target.value)} />
              {type === 'institution' && <span className="mt-1 block text-xs text-ink-secondary">Must end in .edu.ng. A 6-digit verification code will be sent to this email; sign-in opens after verification.</span>}
            </Field>
          </div>
          <Field label="Admin password"><input required type="password" minLength={8} className={inputCls} value={form.password} onChange={(e) => set('password', e.target.value)} /></Field>
          <div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <Field label="Main latitude (optional)"><input className={inputCls} value={form.latitude} onChange={(e) => set('latitude', e.target.value)} /></Field>
            <Field label="Main longitude (optional)"><input className={inputCls} value={form.longitude} onChange={(e) => set('longitude', e.target.value)} /></Field>
            <button type="button" className={btnSecondary} onClick={useMyLocation}><MapPin className="h-4 w-4" /> Use my location</button>
          </div>
          <p className="text-xs text-ink-secondary">Default geofence radius: <strong>300 metres</strong> (plus GPS accuracy tolerance).</p>
          <button className={`${btnPrimary} w-full`} disabled={busy || (type === 'institution' && (!institution || alreadyRegistered))}>{busy ? 'Creating…' : type === 'institution' ? 'Create institution account and send verification code' : 'Create organisation and continue'}</button>
          {alreadyRegistered && <p className="text-center text-sm text-ink-secondary">Already set up? <Link className="font-bold text-brand-hover" to="/login">Staff sign in</Link></p>}
        </form>
      </Card>
    </div>
  );
}

export function VerifyEmail() {
  const [params] = useSearchParams(); const navigate = useNavigate();
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [code, setCode] = useState('');
  const [delivery, setDelivery] = useState(params.get('delivery') ?? '');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false); const [cooldown, setCooldown] = useState(0);
  const linkToken = params.get('token') ?? '';
  const [linkState, setLinkState] = useState<'idle' | 'working' | 'done' | 'failed'>(linkToken ? 'working' : 'idle');
  useEffect(() => {
    if (!linkToken || !email) return;
    let cancelled = false;
    api.verifyEmail(email.trim().toLowerCase(), '', linkToken)
      .then(() => { if (!cancelled) { setLinkState('done'); toast.success('Institution email verified. Sign in to continue.'); } })
      .catch((err) => { if (!cancelled) { setLinkState('failed'); setError(err); } });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkToken]);
  useEffect(() => {
    if (!cooldown) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      await api.verifyEmail(email.trim().toLowerCase(), code.trim());
      toast.success('Institution email verified. Sign in to continue.');
      navigate('/login');
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  const resend = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api.resendVerification(email.trim().toLowerCase());
      setDelivery(r.delivery); setCooldown(60);
      if (r.delivery === 'sent') toast.success('New verification code sent to your institution email.');
      else if (r.delivery === 'not_required') toast.success('This email does not need verification. Sign in.');
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  return (
    <div className="mx-auto max-w-md space-y-5">
      <div><h1 className="text-3xl font-black">Verify institution email</h1>
        <p className="mt-1 text-ink-secondary">Enter the 6-digit code sent to your .edu.ng institution email, or open the verification link in that email. Both expire in 30 minutes. Once verified, sign in as admin.</p></div>
      <Card><form onSubmit={submit} className="space-y-4">
        <ErrorBox error={error} />
        {linkState === 'working' && <p className="rounded-md border border-line bg-canvas px-4 py-3 text-sm text-ink-secondary">Verifying from your email link…</p>}
        {linkState === 'done' && <p className="rounded-md border border-line bg-brand-soft px-4 py-3 text-sm font-bold text-brand-hover">Institution email verified. <Link className="underline" to="/login">Sign in as admin</Link></p>}
        {linkState === 'failed' && <p className="rounded-md border border-line bg-canvas px-4 py-3 text-sm text-ink-secondary">That verification link did not work (expired or already used). Enter the 6-digit code from the email, or resend a new code and link below.</p>}
        {delivery === 'not_configured' && <p className="rounded-md border border-line bg-canvas px-4 py-3 text-sm text-ink-secondary">
          Email sending is not configured on this deployment yet, so no code could be delivered. Your account is created and pending verification — once email sending is configured, use Resend code below.
        </p>}
        {delivery === 'failed' && <p className="rounded-md border border-line bg-canvas px-4 py-3 text-sm text-ink-secondary">
          The verification email could not be delivered. Check the address, then resend the code.
        </p>}
        <Field label="Institution email (.edu.ng)"><input required type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="6-digit verification code">
          <input required inputMode="numeric" autoComplete="one-time-code" maxLength={6} className={`${inputCls} text-center text-2xl font-bold tracking-[0.4em]`}
            value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="000000" />
        </Field>
        <button className={`${btnPrimary} w-full`} disabled={busy || code.length !== 6}>{busy ? 'Verifying…' : 'Verify email'}</button>
        <button type="button" className={`${btnSecondary} w-full`} disabled={busy || cooldown > 0 || !email} onClick={resend}>
          {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
        </button>
        <p className="text-center text-sm text-ink-secondary">Already verified? <Link className="font-bold text-brand-hover" to="/login">Staff sign in</Link></p>
      </form></Card>
    </div>
  );
}

export function Login() {
  const { login } = useAuth(); const navigate = useNavigate();
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  const [unverifiedEmail, setUnverifiedEmail] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null); setUnverifiedEmail('');
    try { const r = await login(email, password); navigate(r.user.role === 'super_admin' ? '/super' : r.user.mustChangePassword ? '/app/settings' : '/app'); }
    catch (err) {
      setError(err);
      if (err instanceof ApiError && err.data?.code === 'email_not_verified') setUnverifiedEmail(err.data.email ?? email);
    } finally { setBusy(false); }
  };
  return (
    <div className="mx-auto max-w-md space-y-5">
      <div><h1 className="text-3xl font-black">Staff sign in</h1><p className="mt-1 text-ink-secondary">Admin, lecturer and manager accounts. Students and staff use check-in with their passkey.</p></div>
      <Card><form onSubmit={submit} className="space-y-4">
        <ErrorBox error={error} />
        <Field label="Email"><input required type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password"><input required type="password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <button className={`${btnPrimary} w-full`} disabled={busy}><LogIn className="h-4 w-4" />{busy ? 'Signing in…' : 'Sign in'}</button>
        {unverifiedEmail && <p className="text-center text-sm text-ink-secondary">
          <Link className="font-bold text-brand-hover" to={`/verify-email?email=${encodeURIComponent(unverifiedEmail)}`}>Enter verification code or resend it</Link>
        </p>}
        <p className="text-center text-sm text-ink-secondary">New organisation? <Link className="font-bold text-brand-hover" to="/setup">Set it up</Link></p>
      </form></Card>
    </div>
  );
}

function useOrganisationLookup(initialCode: string, autoSaved = true) {
  const [code, setCode] = useState(initialCode);
  const [org, setOrg] = useState<Organisation | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const lookup = async (value = code) => {
    if (!value.trim()) { setError(new Error('Enter the organisation invite code given by your admin/lecturer/HR.')); return null; }
    setBusy(true); setError(null);
    try { const r = await api.publicOrganisation(value.trim()); setOrg(r.organisation); localStorage.setItem('attendix-invite-code', value.trim().toUpperCase()); return r.organisation; }
    catch (e) { setOrg(null); setError(e); return null; }
    finally { setBusy(false); }
  };
  useEffect(() => { const saved = initialCode || (autoSaved ? localStorage.getItem('attendix-invite-code') || '' : ''); if (saved) { setCode(saved); void lookup(saved); } /* eslint-disable-next-line */ }, []);
  return { code, setCode, org, setOrg, error, setError, busy, lookup };
}

export function Register() {
  const [params] = useSearchParams();
  const expectedType = params.get('type');
  const institutionFlow = expectedType !== 'company';
  const { code, setCode, org, setOrg, error, setError, busy, lookup } = useOrganisationLookup(params.get('invite') ?? '', !institutionFlow);
  const [entryMode, setEntryMode] = useState<'school' | 'invite'>(params.get('invite') ? 'invite' : 'school');
  const [schoolNotRegistered, setSchoolNotRegistered] = useState<InstitutionOption | null>(null);
  const [resolvingSchool, setResolvingSchool] = useState(false);
  const [courses, setCourses] = useState<Course[]>([]); const [teams, setTeams] = useState<Team[]>([]);
  const [form, setForm] = useState({ name: '', externalId: '', departmentName: '', programme: '', yearOfStudy: '', sessionYear: '', semester: '', teamId: '' });
  const [courseIds, setCourseIds] = useState<string[]>([]);
  const [done, setDone] = useState<Member | null>(null); const [submitting, setSubmitting] = useState(false);
  // NBTE / NUC institution flow state
  const [instIndex, setInstIndex] = useState<InstitutionOption[]>([]);
  const [instMeta, setInstMeta] = useState<any>(null);
  const [instQuery, setInstQuery] = useState('');
  const [institution, setInstitution] = useState<InstitutionOption | null>(null);
  const [departments, setDepartments] = useState<{ department: string; programmes: ProgrammeOption[] }[]>([]);
  const [deptNote, setDeptNote] = useState('');
  const [curriculum, setCurriculum] = useState<any>(null);
  const [curriculumSelected, setCurriculumSelected] = useState<string[]>([]);
  useEffect(() => {
    if (institutionFlow) {
      loadInstitutionIndex().then(({ institutions, nbteMeta }) => { setInstIndex(institutions); setInstMeta(nbteMeta); }).catch(() => {});
      loadCurriculum().then(setCurriculum).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!org) return;
    if (org.type === 'institution') {
      api.publicCourses(code).then((r) => setCourses(r.courses)).catch(() => setCourses([]));
    } else api.publicTeams(code).then((r) => setTeams(r.teams)).catch(() => setTeams([]));
  }, [org, code]);
  const instResults = useMemo(() => searchInstitutions(instIndex, instQuery, 30), [instIndex, instQuery]);
  const chooseInstitution = async (inst: InstitutionOption) => {
    setInstitution(inst); setInstQuery(inst.n);
    setForm((f) => ({ ...f, departmentName: '', programme: '', yearOfStudy: '' }));
    setCurriculumSelected([]);
    const { departments: depts, sourceNote } = await loadDepartments(inst);
    setDepartments(depts); setDeptNote(sourceNote);
  };
  // Student entry: search school name, click the institution. If it has an
  // Attendix account, proceed into its registration; otherwise explain.
  const chooseSchool = async (inst: InstitutionOption) => {
    setResolvingSchool(true); setError(null); setSchoolNotRegistered(null);
    try {
      const r = await api.resolveInstitution(inst.regulator, profileCodeOf(inst));
      if (r.registered && r.organisation?.invite_code) {
        setCode(r.organisation.invite_code);
        const found = await lookup(r.organisation.invite_code);
        if (found) await chooseInstitution(inst);
      } else {
        setOrg(null); setInstitution(null); setSchoolNotRegistered(inst); setInstQuery(inst.n);
      }
    } catch (e) { setError(e); }
    finally { setResolvingSchool(false); }
  };
  const deptProgrammes = departments.find((d) => d.department === form.departmentName)?.programmes ?? [];
  const levelOptions = form.programme ? levelsForProgramme(form.programme, institution?.t ?? '') : [];
  const curriculumResult = form.programme && form.yearOfStudy && form.semester
    ? curriculumCourses(curriculum, form.programme, form.yearOfStudy, form.semester, institution ?? org) : null;
  useEffect(() => {
    // Pre-select all curriculum courses for the chosen level/semester;
    // the student confirms by unticking any they are not registering.
    setCurriculumSelected(curriculumResult ? curriculumResult.courses.map((c: any) => c.code) : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.programme, form.yearOfStudy, form.semester, curriculum, institution, org]);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const enrolPasskey = async (member: Member) => {
    if (!passkeySupported()) { toast.error('Passkeys are not supported in this browser. Registration is saved; enrol on your phone browser.'); return; }
    try {
      const options = await api.webauthnRegisterOptions(member.id);
      const response = await createPasskey(options);
      await api.webauthnRegisterVerify(member.id, response.response ? { ...response, ...response.response } : response);
      toast.success('Passkey enrolled on this phone');
      setDone({ ...member, passkey_enrolled: 1 });
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Passkey enrolment failed'); }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (!org) return;
    setSubmitting(true); setError(null);
    try {
      const chosenCurriculum = curriculumResult
        ? curriculumResult.courses.filter((c: any) => curriculumSelected.includes(c.code))
          .map((c: any) => ({ code: c.code, title: c.title, creditUnits: c.creditUnits, source: c.institutionScope ? 'Federal Polytechnic Ukana curriculum' : 'NBTE curriculum' }))
        : [];
      const r = await api.publicRegister(code, {
        ...form, courseIds, teamId: form.teamId || undefined,
        institutionName: institution?.n, institutionType: institution?.t,
        institutionRegulator: institution?.regulator,
        nbteInstitutionId: institution?.regulator === 'NBTE' ? institution.id : undefined,
        curriculumCourses: chosenCurriculum,
      });
      setDone(r.member);
      localStorage.setItem('attendix-member', JSON.stringify({ inviteCode: code.toUpperCase(), externalId: form.externalId, memberId: r.member.id, name: form.name }));
      toast.success(r.alreadyRegistered ? 'You were already registered — profile loaded' : 'Registration complete');
    } catch (err) { setError(err); } finally { setSubmitting(false); }
  };
  const downloadPdf = async () => {
    if (!done || !org) return;
    const { jsPDF } = await import('jspdf');
    const doc = new jsPDF();
    doc.setFontSize(20); doc.text('Attendix Registration', 20, 25);
    doc.setFontSize(12);
    doc.text([`Organisation: ${org.name}`, `Name: ${done.name}`, `${org.type === 'institution' ? 'Matric number' : 'Staff ID'}: ${done.external_id}`,
      `Department/Unit: ${form.departmentName || '-'}`, `Invite code: ${code.toUpperCase()}`,
      `Passkey enrolled: ${done.passkey_enrolled ? 'Yes' : 'Not yet'}`], 20, 45);
    doc.save('attendix-registration.pdf');
  };
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div><h1 className="text-3xl font-black">{expectedType === 'company' ? 'Staff registration' : 'Student registration'}</h1>
      <p className="mt-1 text-ink-secondary">Register once, enrol your fingerprint/face passkey, then sign attendance from your own phone.</p></div>
      {institutionFlow && entryMode === 'school' ? (
      <Card title="1. Find your school" subtitle="Search your school name and click your institution — no code needed.">
        <input className={inputCls} value={instQuery} placeholder="Search school name… e.g. Federal Polytechnic Ukana, University of Lagos"
          onChange={(e) => { setInstQuery(e.target.value); setSchoolNotRegistered(null); }} />
        <p className="mt-1 text-xs text-ink-secondary">
          {instIndex.length ? `${instIndex.length.toLocaleString()} institutions — NBTE register and NUC-approved universities${instMeta?.harvestedAt ? `, as at ${instMeta.harvestedAt}` : ''}.` : 'Loading institution database…'}
        </p>
        <div className="mt-3"><ErrorBox error={error} /></div>
        {!org && instQuery.trim().length >= 2 && !schoolNotRegistered && (
          <div className="mt-2 max-h-72 space-y-1 overflow-y-auto">
            {instResults.length ? instResults.map((inst) => (
              <button key={`${inst.regulator}-${inst.id}`} type="button" disabled={resolvingSchool} onClick={() => void chooseSchool(inst)}
                className="block w-full rounded-xl border border-line px-3 py-2 text-left text-sm hover:border-brand hover:bg-brand-soft">
                <strong>{inst.n}</strong><br />
                <span className="text-ink-secondary">{inst.t} · {inst.o}{inst.s ? ` · ${inst.s}` : ''} · {inst.regulator}</span>
              </button>)) : <Empty text="No institution matches that search. Check the spelling of your school name." />}
          </div>
        )}
        {resolvingSchool && <p className="mt-2 text-sm text-ink-secondary">Checking your institution on Attendix…</p>}
        {schoolNotRegistered && (
          <div className="mt-3 rounded-xl border border-late bg-late-bg px-4 py-3 text-sm text-late-text">
            <p><strong>{schoolNotRegistered.n}</strong> has not created its Attendix account yet, so student registration is not open for it here.</p>
            <p className="mt-1">Ask your institution admin, lecturer or SUG to set up the institution account with its {schoolNotRegistered.regulator} profile code ({profileCodeOf(schoolNotRegistered)}), then come back and search your school again.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link className={btnSecondary} to="/setup">Register this institution</Link>
              <button type="button" className={btnSecondary} onClick={() => { setSchoolNotRegistered(null); setInstQuery(''); }}>Search another school</button>
            </div>
          </div>
        )}
        {org && <p className="mt-3 flex items-center gap-2 rounded-xl bg-brand-soft px-4 py-3 text-sm font-bold text-brand-hover"><CheckCircle2 className="h-5 w-5" />{org.name} · Institution interface</p>}
        <p className="mt-3 text-sm text-ink-secondary">Have an invite code from your lecturer/admin? <button type="button" className="font-bold text-brand-hover" onClick={() => setEntryMode('invite')}>Use invite code instead</button></p>
      </Card>
      ) : (
      <Card title="1. Find your organisation" subtitle="Use the invite code from your admin, lecturer or HR.">
        <div className="flex gap-2">
          <input className={inputCls} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="e.g. FEDP-AB12C" />
          <button className={btnPrimary} disabled={busy} onClick={() => void lookup()}>{busy ? 'Checking…' : 'Find'}</button>
        </div>
        <div className="mt-3"><ErrorBox error={error} /></div>
        {org && <p className="mt-3 flex items-center gap-2 rounded-xl bg-brand-soft px-4 py-3 text-sm font-bold text-brand-hover"><CheckCircle2 className="h-5 w-5" />{org.name} · {org.type === 'institution' ? 'Institution interface' : 'Company / parastatal interface'}</p>}
        {institutionFlow && <p className="mt-3 text-sm text-ink-secondary">No code? <button type="button" className="font-bold text-brand-hover" onClick={() => setEntryMode('school')}>Search your school name instead</button></p>}
      </Card>
      )}
      {org && !done && (
        <Card title={org.type === 'institution' ? '2. Your student details & courses' : '2. Your staff details & team'}>
          <form onSubmit={submit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name"><input required className={inputCls} value={form.name} onChange={(e) => set('name', e.target.value)} /></Field>
              <Field label={org.type === 'institution' ? 'Matric number' : 'Staff ID'}><input required className={inputCls} value={form.externalId} onChange={(e) => set('externalId', e.target.value)} /></Field>
              {org.type !== 'institution' && <>
                <Field label="Department / unit"><input className={inputCls} value={form.departmentName} onChange={(e) => set('departmentName', e.target.value)} /></Field>
                <Field label="Team / shift"><select className={inputCls} value={form.teamId} onChange={(e) => set('teamId', e.target.value)}><option value="">Select team (if assigned)</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}{t.shift_start ? ` · ${t.shift_start}-${t.shift_end ?? ''}` : ''}</option>)}</select>
                {!teams.length && <span className="mt-1 block text-xs text-ink-secondary">No team/shift yet — HR must create one and assign you before check-in.</span>}</Field>
              </>}
            </div>
            {org.type === 'institution' && <>
              <div>
                {!institution && <Field label="Find your institution">
                  <input className={inputCls} value={instQuery} placeholder="Search polytechnics, universities, colleges… e.g. Federal Polytechnic Ukana"
                    onChange={(e) => { setInstQuery(e.target.value); setInstitution(null); }} />
                </Field>}
                {!institution && <p className="mt-1 text-xs text-ink-secondary">
                  {instIndex.length ? `${instIndex.length.toLocaleString()} institutions — NBTE register (polytechnics & technical institutions) and NUC-approved universities${instMeta?.harvestedAt ? `, as at ${instMeta.harvestedAt}` : ''}.` : 'Loading institution database…'}
                </p>}
                {!institution && instQuery.trim().length >= 2 && (
                  <div className="mt-2 max-h-64 space-y-1 overflow-y-auto">
                    {instResults.length ? instResults.map((inst) => (
                      <button key={`${inst.regulator}-${inst.id}`} type="button" onClick={() => void chooseInstitution(inst)}
                        className="block w-full rounded-xl border border-line px-3 py-2 text-left text-sm hover:border-brand hover:bg-brand-soft">
                        <strong>{inst.n}</strong><br />
                        <span className="text-ink-secondary">{inst.t} · {inst.o}{inst.s ? ` · ${inst.s}` : ''} · {inst.regulator}{inst.c ? ` · ${inst.c} approved programmes` : ''}</span>
                      </button>)) : <Empty text="No institution matches that search. Check the spelling, or continue and type your department/programme manually." />}
                  </div>
                )}
                {institution && <p className="mt-2 flex items-center gap-2 rounded-xl bg-brand-soft px-4 py-3 text-sm font-bold text-brand-hover">
                  <CheckCircle2 className="h-5 w-5" />{institution.n} · {institution.t} · {institution.regulator}
                </p>}
              </div>
              {deptNote && <p className="text-xs text-ink-secondary">{deptNote}</p>}
              <div className="grid gap-4 sm:grid-cols-2">
                {departments.length ? <>
                  <Field label="Department">
                    <select required className={inputCls} value={form.departmentName}
                      onChange={(e) => setForm((f) => ({ ...f, departmentName: e.target.value, programme: '', yearOfStudy: '' }))}>
                      <option value="">Select approved department</option>
                      {departments.map((d) => <option key={d.department} value={d.department}>{d.department}</option>)}
                    </select>
                  </Field>
                  <Field label="Programme">
                    <select required className={inputCls} value={form.programme} disabled={!form.departmentName}
                      onChange={(e) => setForm((f) => ({ ...f, programme: e.target.value, yearOfStudy: '' }))}>
                      <option value="">Select approved programme</option>
                      {deptProgrammes.map((p) => <option key={p.name} value={p.name}>{p.name}{p.accreditation ? ` — ${p.accreditation}` : ''}{p.status && p.status !== 'Active' ? ` (${p.status})` : ''}</option>)}
                    </select>
                  </Field>
                </> : <>
                  <Field label="Department"><input className={inputCls} value={form.departmentName} onChange={(e) => set('departmentName', e.target.value)} placeholder="e.g. Computer Science" /></Field>
                  <Field label="Programme"><input className={inputCls} value={form.programme} onChange={(e) => set('programme', e.target.value)} placeholder="e.g. ND Computer Science / B.Sc. Computer Science" /></Field>
                </>}
                <Field label="Level">
                  {levelOptions.length
                    ? <select required className={inputCls} value={form.yearOfStudy} onChange={(e) => set('yearOfStudy', e.target.value)}>
                        <option value="">Select level</option>
                        {levelOptions.map((l) => <option key={l} value={l}>{l}</option>)}
                      </select>
                    : <input className={inputCls} value={form.yearOfStudy} onChange={(e) => set('yearOfStudy', e.target.value)} placeholder="ND1 / HND2 / 300 Level" />}
                </Field>
                <Field label="Session">
                  <select required className={inputCls} value={form.sessionYear} onChange={(e) => set('sessionYear', e.target.value)}>
                    <option value="">Select session</option>
                    {sessionOptions().map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </Field>
                <Field label="Semester"><select required className={inputCls} value={form.semester} onChange={(e) => set('semester', e.target.value)}><option value="">Select</option><option>First</option><option>Second</option></select></Field>
              </div>
              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-ink-secondary">Registered courses</p>
                {curriculumResult ? <>
                  <p className="mb-2 text-xs text-ink-secondary">NBTE curriculum courses for {form.programme}, {form.yearOfStudy}, {form.semester} semester — untick any you are not registering.</p>
                  <div className="grid gap-2 sm:grid-cols-2">{curriculumResult.courses.map((c: any) => (
                    <label key={c.code} className={`flex cursor-pointer gap-2 rounded-xl border p-3 text-sm ${curriculumSelected.includes(c.code) ? 'border-brand bg-brand-soft' : 'border-line'}`}>
                      <input type="checkbox" checked={curriculumSelected.includes(c.code)}
                        onChange={(e) => setCurriculumSelected((ids) => e.target.checked ? [...ids, c.code] : ids.filter((id) => id !== c.code))} />
                      <span><strong>{c.code}</strong> — {c.title}{c.creditUnits ? <><br /><span className="text-ink-secondary">{c.creditUnits} credit units · NBTE curriculum</span></> : null}</span>
                    </label>))}</div>
                </> : <>
                  {form.programme && form.yearOfStudy && form.semester && (
                    <p className="mb-2 text-xs text-ink-secondary">Curriculum courses are not yet loaded for this programme — select from your institution courses below.</p>
                  )}
                  {courses.length ? <div className="grid gap-2 sm:grid-cols-2">{courses.map((c) => (
                    <label key={c.id} className={`flex cursor-pointer gap-2 rounded-xl border p-3 text-sm ${courseIds.includes(c.id) ? 'border-brand bg-brand-soft' : 'border-line'}`}>
                      <input type="checkbox" checked={courseIds.includes(c.id)} onChange={(e) => setCourseIds((ids) => e.target.checked ? [...ids, c.id] : ids.filter((id) => id !== c.id))} />
                      <span><strong>{courseDisplayLabel(c)}</strong><br /><span className="text-ink-secondary">{c.department_name ?? ''} {c.year_of_study ?? ''}</span></span>
                    </label>))}</div> : <Empty text="No institution courses have been created yet. You can complete registration now and your lecturer/admin can enrol you into courses." />}
                </>}
              </div>
            </>}
            <button className={`${btnPrimary} w-full`} disabled={submitting}>{submitting ? 'Registering…' : 'Complete registration'}</button>
          </form>
        </Card>
      )}
      {done && org && (
        <Card title="Registration complete" subtitle={`${done.name} · ${done.external_id} · ${org.name}`}>
          <div className="space-y-4">
            <p className="text-sm text-ink-secondary">{done.passkey_enrolled ? 'Your passkey is enrolled on this phone.' : 'Enrol your fingerprint/face passkey now so check-in can verify it is really you.'}</p>
            <div className="flex flex-wrap gap-2">
              {!done.passkey_enrolled && <button className={btnPrimary} onClick={() => void enrolPasskey(done)}><Fingerprint className="h-4 w-4" /> Enrol passkey</button>}
              <button className={btnSecondary} onClick={() => void downloadPdf()}>Download registration PDF</button>
              <Link className={btnSecondary} to={org.type === 'institution' ? '/check-in' : '/check-in?type=staff'}>Go to check-in</Link>
              <Link className={btnSecondary} to="/member/id">View digital ID</Link>
            </div>
          </div>
        </Card>
      )}
      {done && org && org.type === 'institution' && (
        <CourseRegistration code={code} externalId={done.external_id}
          member={{ ...done, programme: form.programme || done.programme, year_of_study: form.yearOfStudy || done.year_of_study, semester: form.semester || done.semester, session_year: form.sessionYear || done.session_year, institution_type: institution?.t }} />
      )}
    </div>
  );
}

/** Student course registration: automatically registered courses to confirm,
 *  drop/add, and carryover/borrowed courses from a previous level/semester. */
export function CourseRegistration({ code, externalId, member }: { code: string; externalId: string; member: Member }) {
  const [rows, setRows] = useState<any[]>([]);
  const [orgCourses, setOrgCourses] = useState<Course[]>([]);
  const [orgIdentity, setOrgIdentity] = useState<any>(null);
  const [curriculum, setCurriculum] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showCarryover, setShowCarryover] = useState(false);
  const [carryLevel, setCarryLevel] = useState('');
  const [carrySemester, setCarrySemester] = useState('First');
  const [carrySession, setCarrySession] = useState('');
  const [carrySelected, setCarrySelected] = useState<string[]>([]);
  const [borrowSearch, setBorrowSearch] = useState('');
  const [borrowSelected, setBorrowSelected] = useState<string[]>([]);
  const load = useCallback(async () => {
    try {
      const r = await api.publicMember(code, externalId);
      setRows(r.enrollments ?? []);
    } catch { /* keep current rows */ }
    finally { setLoading(false); }
  }, [code, externalId]);
  useEffect(() => {
    void load();
    api.publicCourses(code).then((r) => setOrgCourses(r.courses)).catch(() => {});
    api.publicOrganisation(code).then((r) => setOrgIdentity(r.organisation)).catch(() => {});
    loadCurriculum().then(setCurriculum).catch(() => {});
  }, [load, code]);
  const units = rows.reduce((n, e) => n + (Number(e.credit_units) || 0), 0);
  const preCount = rows.filter((e) => e.status === 'pre_registered').length;
  const levelOptions = member.programme ? levelsForProgramme(member.programme, member.institution_type ?? '') : [];
  const carryResult = member.programme && carryLevel
    ? curriculumCourses(curriculum, member.programme, carryLevel, carrySemester, orgIdentity ?? member) : null;
  const enrolledIds = new Set(rows.map((e) => e.course_id));
  const borrowable = orgCourses.filter((c) => !enrolledIds.has(c.id)
    && `${c.course_name} ${c.course_code ?? ''}`.toLowerCase().includes(borrowSearch.toLowerCase()));
  const apply = async (fn: () => Promise<any>, message: string) => {
    setBusy(true);
    try { const r = await fn(); setRows(r.enrollments ?? rows); setCarrySelected([]); setBorrowSelected([]); toast.success(message); }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Failed'); }
    finally { setBusy(false); }
  };
  if (loading) return <Card title="Course registration"><Loading text="Loading your courses…" /></Card>;
  return (
    <Card title="Course registration"
      subtitle={`${member.programme ?? ''} ${member.year_of_study ?? ''} ${member.semester ? `· ${member.semester} semester` : ''} · ${rows.length} courses · ${units} credit units`}>
      <div className="space-y-5">
        {preCount > 0 && (
          <div className="rounded-md border border-line bg-brand-soft px-4 py-3 text-sm text-ink">
            <strong>{preCount} course{preCount === 1 ? '' : 's'} automatically registered</strong> for you from the curriculum.
            Drop any you are not taking, add carryover courses if needed, then click <strong>Register courses</strong> to confirm.
          </div>
        )}
        {rows.length ? <div className="space-y-2">{rows.map((e) => (
          <div key={e.course_id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line px-4 py-3">
            <span className="text-sm"><strong>{courseDisplayLabel(e)}</strong>
              <span className="block text-xs text-ink-secondary">{[e.credit_units ? `${e.credit_units} credit units` : '', e.level, e.semester ? `${e.semester} semester` : '', e.session_year, e.source].filter(Boolean).join(' · ')}</span></span>
            <span className="flex items-center gap-2"><StatusBadge status={e.status ?? 'registered'} />
              <button className={btnDanger} disabled={busy}
                onClick={() => void apply(() => api.publicCourseDrop(code, { externalId, courseId: e.course_id }), 'Course dropped')}>Drop</button></span>
          </div>))}</div>
          : <Empty text="No courses yet. Add carryover/borrowed courses below, or ask your lecturer/admin to assign your courses." />}
        <div className="flex flex-wrap gap-2">
          {preCount > 0 && (
            <button className={`${btnPrimary} h-12 px-6`} disabled={busy}
              onClick={() => void apply(() => api.publicCourseRegister(code, externalId), 'Courses registered for this semester')}>
              <CheckCircle2 className="h-5 w-5" /> Register courses ({units} credit units)
            </button>
          )}
          <button className={btnSecondary} onClick={() => setShowCarryover((v) => !v)}>
            <BookOpen className="h-4 w-4" /> {showCarryover ? 'Hide carryover / borrowed courses' : 'Add carryover / borrowed course'}
          </button>
        </div>
        {showCarryover && (
          <div className="space-y-4 rounded-lg border border-line bg-brand-soft p-4">
            <div>
              <p className="font-black">Carryover / borrowed course</p>
              <p className="text-sm text-ink-secondary">Choose the previous level and semester where the course belongs, then select the course(s) you are carrying over. They are marked <strong>carryover</strong> in your register and your lecturer can see them.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Previous level">
                {levelOptions.length
                  ? <select className={inputCls} value={carryLevel} onChange={(e) => { setCarryLevel(e.target.value); setCarrySelected([]); }}>
                      <option value="">Select level</option>
                      {levelOptions.map((l: string) => <option key={l} value={l}>{l}</option>)}
                    </select>
                  : <input className={inputCls} value={carryLevel} onChange={(e) => setCarryLevel(e.target.value)} placeholder="ND1 / 100 Level" />}
              </Field>
              <Field label="Semester"><select className={inputCls} value={carrySemester} onChange={(e) => { setCarrySemester(e.target.value); setCarrySelected([]); }}>
                <option>First</option><option>Second</option></select></Field>
              <Field label="Session (optional)"><select className={inputCls} value={carrySession} onChange={(e) => setCarrySession(e.target.value)}>
                <option value="">Select session</option>
                {sessionOptions().map((s: string) => <option key={s} value={s}>{s}</option>)}
              </select></Field>
            </div>
            {carryLevel && (carryResult ? <>
              <div className="grid max-h-64 gap-2 overflow-y-auto sm:grid-cols-2">{carryResult.courses.map((c: any) => (
                <label key={c.code} className={`flex cursor-pointer gap-2 rounded-md border bg-surface p-3 text-sm ${carrySelected.includes(c.code) ? 'border-brand bg-brand-soft' : 'border-line'}`}>
                  <input type="checkbox" checked={carrySelected.includes(c.code)}
                    onChange={(ev) => setCarrySelected((ids) => ev.target.checked ? [...ids, c.code] : ids.filter((id) => id !== c.code))} />
                  <span><strong>{c.code}</strong> — {c.title}<span className="block text-xs text-ink-secondary">{c.creditUnits ? `${c.creditUnits} credit units · ` : ''}{carryLevel} · {carrySemester} semester · NBTE curriculum</span></span>
                </label>))}</div>
              <button className={btnPrimary} disabled={busy || !carrySelected.length}
                onClick={() => void apply(() => api.publicCourseAdd(code, {
                  externalId, kind: 'carryover', level: carryLevel, semester: carrySemester,
                  sessionYear: carrySession || undefined,
                  curriculumCourses: carryResult.courses.filter((c: any) => carrySelected.includes(c.code))
                    .map((c: any) => ({ code: c.code, title: c.title, creditUnits: c.creditUnits, source: c.institutionScope ? 'Federal Polytechnic Ukana curriculum' : 'NBTE curriculum' })),
                }), 'Carryover course(s) added to your register')}>
                Add carryover courses ({carrySelected.length})
              </button>
            </> : <p className="text-sm text-ink-secondary">Curriculum courses are not loaded for {member.programme} {carryLevel} {carrySemester} semester. Borrow from your institution courses below instead.</p>)}
            <div>
              <p className="mb-2 text-xs font-black uppercase tracking-wide text-ink-secondary">Or borrow an institution course</p>
              <input className={inputCls} value={borrowSearch} onChange={(e) => setBorrowSearch(e.target.value)} placeholder="Search course code / title…" />
              <div className="mt-2 grid max-h-48 gap-2 overflow-y-auto sm:grid-cols-2">
                {borrowable.length ? borrowable.map((c) => (
                  <label key={c.id} className={`flex cursor-pointer gap-2 rounded-md border bg-surface p-3 text-sm ${borrowSelected.includes(c.id) ? 'border-brand bg-brand-soft' : 'border-line'}`}>
                    <input type="checkbox" checked={borrowSelected.includes(c.id)}
                      onChange={(ev) => setBorrowSelected((ids) => ev.target.checked ? [...ids, c.id] : ids.filter((id) => id !== c.id))} />
                    <span><strong>{courseDisplayLabel(c)}</strong><span className="block text-xs text-ink-secondary">{[c.department_name, c.year_of_study, c.credit_units ? `${c.credit_units} units` : ''].filter(Boolean).join(' · ')}</span></span>
                  </label>)) : <Empty text="No institution courses available to borrow." />}
              </div>
              <button className={`${btnPrimary} mt-3`} disabled={busy || !borrowSelected.length}
                onClick={() => void apply(() => api.publicCourseAdd(code, {
                  externalId, kind: 'borrowed', level: carryLevel || undefined,
                  semester: carrySemester, sessionYear: carrySession || undefined, courseIds: borrowSelected,
                }), 'Borrowed course(s) added to your register')}>
                Add borrowed courses ({borrowSelected.length})
              </button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

async function memberAssertion(member: Member) {
  if (!member.passkey_enrolled) return undefined;
  const options = await api.webauthnAuthOptions(member.id);
  const assertion = await getPasskeyAssertion(options);
  return { ...assertion, ...assertion.response };
}

function StudentCheckIn() {
  const [params] = useSearchParams();
  const saved = useMemo(() => { try { return JSON.parse(localStorage.getItem('attendix-member') ?? '{}'); } catch { return {}; } }, []);
  const { code, setCode, org, error, setError, busy, lookup } = useOrganisationLookup(params.get('invite') ?? saved.inviteCode ?? '');
  const [externalId, setExternalId] = useState(saved.externalId ?? '');
  const [sessionId, setSessionId] = useState(params.get('session') ?? '');
  const [sessionCode, setSessionCode] = useState(params.get('code') ?? '');
  const [member, setMember] = useState<Member | null>(null);
  const [result, setResult] = useState<any>(null); const [submitting, setSubmitting] = useState(false);
  const [distance, setDistance] = useState<string>('');
  const scannerRef = useRef<any>(null);
  const [scanning, setScanning] = useState(false);

  const findMember = async () => {
    if (!org) { await lookup(); return null; }
    const r = await api.publicMember(code, externalId.trim());
    setMember(r.member); return r.member;
  };
  const startScanner = async () => {
    try {
      const { Html5QrcodeScanner } = await import('html5-qrcode');
      setScanning(true);
      const scanner = new Html5QrcodeScanner('attendix-qr-reader', { fps: 10, qrbox: 240 }, false);
      scannerRef.current = scanner;
      scanner.render((decoded: string) => {
        try {
          const url = new URL(decoded);
          setSessionId(url.searchParams.get('session') ?? sessionId);
          setSessionCode(url.searchParams.get('code') ?? '');
          if (url.searchParams.get('invite')) setCode(url.searchParams.get('invite')!);
        } catch { setSessionCode(decoded.replace(/\D/g, '').slice(0, 6)); }
        void scanner.clear().catch(() => {}); setScanning(false);
        toast.success('Session QR scanned');
      }, () => {});
    } catch { setScanning(false); toast.error('Camera scanning could not start. Enter the session ID and 6-digit code instead.'); }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setSubmitting(true); setError(null); setResult(null);
    try {
      const m = member ?? await findMember();
      if (!m) throw new Error('Find your organisation and enter your matric number first.');
      const fix = await getLocation();
      if (org?.latitude != null && org?.longitude != null) setDistance(`${Math.round(haversineMeters(org.latitude, org.longitude, fix.latitude, fix.longitude))} m from organisation centre (session venue is checked by the server)`);
      const assertion = await memberAssertion(m).catch((err) => { throw new Error(`Passkey step failed: ${err instanceof Error ? err.message : err}`); });
      const r = await api.checkIn({ sessionId: sessionId.trim(), memberId: m.id, code: sessionCode.trim(), ...fix, deviceSignal: deviceSignal(), assertion });
      setResult(r);
      toast.success(r.decision === 'verified' ? 'Verified — attendance recorded' : 'Recorded and flagged for lecturer review');
    } catch (err) {
      if (err instanceof ApiError && err.data?.decision) setResult(err.data);
      setError(err);
    } finally { setSubmitting(false); }
  };
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div><h1 className="text-3xl font-black">Student check-in</h1><p className="mt-1 text-ink-secondary">Scan the lecturer QR or enter the session ID and rotating 6-digit code. Passkey + location are checked by the server.</p></div>
      <Card>
        <form onSubmit={submit} className="space-y-4">
          <ErrorBox error={error} />
          <div className="flex gap-2"><input className={inputCls} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Organisation invite code" /><button type="button" className={btnSecondary} disabled={busy} onClick={() => void lookup()}>{busy ? 'Checking…' : 'Find'}</button></div>
          {org && <p className="text-sm font-bold text-brand-hover">{org.name}</p>}
          <Field label="Matric number"><input required className={inputCls} value={externalId} onChange={(e) => { setExternalId(e.target.value); setMember(null); }} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Session ID"><input required className={inputCls} value={sessionId} onChange={(e) => setSessionId(e.target.value)} placeholder="From lecturer QR/screen" /></Field>
            <Field label="6-digit session code"><input required inputMode="numeric" maxLength={6} className={`${inputCls} text-center text-xl font-black tracking-[0.3em]`} value={sessionCode} onChange={(e) => setSessionCode(e.target.value.replace(/\D/g, ''))} /></Field>
          </div>
          {!scanning ? <button type="button" className={btnSecondary} onClick={() => void startScanner()}><Camera className="h-4 w-4" /> Scan lecturer QR with camera</button>
            : <div id="attendix-qr-reader" className="overflow-hidden rounded-xl border" />}
          {distance && <p className="flex items-center gap-2 text-sm text-ink-secondary"><MapPin className="h-4 w-4" />{distance}</p>}
          <button className={`${btnPrimary} w-full`} disabled={submitting}><Fingerprint className="h-4 w-4" />{submitting ? 'Verifying…' : 'Verify passkey, location and sign in'}</button>
          <p className="text-xs text-ink-secondary">No passkey enrolled yet? <Link className="font-bold text-brand-hover" to="/register?type=institution">Register / enrol first</Link>. Without a passkey the attempt is flagged for lecturer review, never silently verified.</p>
        </form>
      </Card>
      {result && <Card title="Check-in result">
        <div className="space-y-2"><StatusBadge status={result.decision ?? result.status} />
          {result.distanceM != null && <p className="text-sm">Distance from venue: <strong>{result.distanceM} m</strong> (allowed 300 m + GPS accuracy)</p>}
          {result.riskScore != null && <p className="text-sm">Risk score: <strong>{result.riskScore}/100</strong></p>}
          <Reasons reasons={result.reasons} /></div>
      </Card>}
    </div>
  );
}

function StaffCheckIn() {
  const saved = useMemo(() => { try { return JSON.parse(localStorage.getItem('attendix-member') ?? '{}'); } catch { return {}; } }, []);
  const { code, setCode, org, error, setError, busy, lookup } = useOrganisationLookup(saved.inviteCode ?? '');
  const [externalId, setExternalId] = useState(saved.externalId ?? '');
  const [member, setMember] = useState<Member | null>(null); const [teams, setTeams] = useState<Team[]>([]);
  const [teamId, setTeamId] = useState(''); const [result, setResult] = useState<any>(null); const [submitting, setSubmitting] = useState(false);
  const find = async () => {
    setError(null);
    try {
      if (!org) await lookup();
      const r = await api.publicMember(code, externalId.trim());
      setMember(r.member); setTeams(r.teams); setTeamId(r.teams[0]?.id ?? '');
      if (!r.teams.length) setError(new Error('You are not assigned to a team/shift yet. Ask HR/your manager to assign you.'));
    } catch (e) { setError(e); }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (!member || !teamId) return;
    setSubmitting(true); setError(null); setResult(null);
    try {
      const fix = await getLocation();
      const assertion = await memberAssertion(member);
      const r = await api.staffCheckIn({ memberId: member.id, teamId, ...fix, deviceSignal: deviceSignal(), assertion });
      setResult(r); toast.success(r.kind === 'clock_in' ? 'Checked in' : 'Checked out');
    } catch (err) { if (err instanceof ApiError && err.data?.decision) setResult(err.data); setError(err); }
    finally { setSubmitting(false); }
  };
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div><h1 className="text-3xl font-black">Staff check in / out</h1><p className="mt-1 text-ink-secondary">Passkey + workplace geofence. The server marks on-time or late against your shift.</p></div>
      <Card><div className="space-y-4">
        <ErrorBox error={error} />
        <div className="flex gap-2"><input className={inputCls} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Organisation invite code" /><button className={btnSecondary} disabled={busy} onClick={() => void lookup()}>{busy ? 'Checking…' : 'Find'}</button></div>
        {org && <p className="text-sm font-bold text-brand-hover">{org.name}</p>}
        <div className="flex gap-2"><input className={inputCls} value={externalId} onChange={(e) => setExternalId(e.target.value)} placeholder="Staff ID" /><button className={btnSecondary} onClick={() => void find()}>Load my shift</button></div>
        {member && <form onSubmit={submit} className="space-y-4">
          <p className="text-sm"><strong>{member.name}</strong> · {member.external_id} {member.passkey_enrolled ? '· passkey enrolled' : '· no passkey yet (will be flagged)'}</p>
          <Field label="Team / shift"><select required className={inputCls} value={teamId} onChange={(e) => setTeamId(e.target.value)}>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}{t.shift_start ? ` · ${t.shift_start}-${t.shift_end ?? ''}` : ''}</option>)}</select></Field>
          <button className={`${btnPrimary} w-full`} disabled={submitting || !teamId}><Fingerprint className="h-4 w-4" />{submitting ? 'Verifying…' : 'Verify passkey, location and check in'}</button>
        </form>}
      </div></Card>
      {result && <Card title="Check-in result"><div className="space-y-2">
        <p className="font-black capitalize">{kindLabel(result.kind ?? result.decision)}</p>
        {result.status && <StatusBadge status={result.status} />}<Reasons reasons={result.reasons} />
      </div></Card>}
    </div>
  );
}

/** One Check-in menu item serving both flows: student session check-in and staff check in/out. */
export function CheckIn() {
  const [params] = useSearchParams();
  const staff = params.get('type') === 'staff';
  const tab = (active: boolean) =>
    `rounded-md px-4 py-2 text-sm font-bold ${active ? 'bg-brand text-brand-text' : 'border border-line bg-surface text-ink hover:bg-brand-soft'}`;
  return (
    <div className="space-y-5">
      <nav className="mx-auto flex max-w-2xl gap-2" aria-label="Check-in type">
        <Link className={tab(!staff)} to="/check-in">Student check-in</Link>
        <Link className={tab(staff)} to="/check-in?type=staff">Staff check in / out</Link>
      </nav>
      {staff ? <StaffCheckIn /> : <StudentCheckIn />}
    </div>
  );
}

export function MemberId() {
  const saved = useMemo(() => { try { return JSON.parse(localStorage.getItem('attendix-member') ?? '{}'); } catch { return {}; } }, []);
  const { code, setCode, org, error, setError, busy, lookup } = useOrganisationLookup(saved.inviteCode ?? '');
  const [externalId, setExternalId] = useState(saved.externalId ?? '');
  const [data, setData] = useState<any>(null); const [loading, setLoading] = useState(false);
  const load = async () => {
    setLoading(true); setError(null);
    try { if (!org) await lookup(); setData(await api.publicMember(code, externalId.trim())); }
    catch (e) { setError(e); } finally { setLoading(false); }
  };
  useEffect(() => { if (saved.inviteCode && saved.externalId) void load(); /* eslint-disable-next-line */ }, []);
  const member: Member | undefined = data?.member;
  const qrValue = member && org ? JSON.stringify({ attendix: 'member', organisationId: org.id, inviteCode: code.toUpperCase(), memberId: member.id, externalId: member.external_id }) : '';
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div><h1 className="text-4xl font-black tracking-tight">Digital ID & course registration</h1><p className="mt-1 text-ink-secondary">Your personal QR for lecturer/manager-confirmed sign-in when you have no device. That path is always flagged/manual with a reason.</p></div>
      <Card><div className="space-y-3"><ErrorBox error={error} />
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <input className={inputCls} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Invite code" />
          <input className={inputCls} value={externalId} onChange={(e) => setExternalId(e.target.value)} placeholder="Matric / staff ID" />
          <button className={btnPrimary} disabled={busy || loading} onClick={() => void load()}>{loading ? 'Loading…' : 'Show ID'}</button>
        </div></div></Card>
      {loading && <Loading />}
      {member && org && <>
        <section className="overflow-hidden rounded-lg bg-brand-hover p-6 text-brand-text">
          <div className="flex flex-wrap items-center justify-between gap-5">
            <div>
              <p className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.25em] text-brand-text">
                {org.logo && <OrgLogo name={org.name} src={org.logo} size={28} />}
                Attendix · {org.name}</p>
              <div className="mt-3 flex items-center gap-3">
                <Avatar name={member.name} src={member.photo} size={64} className="border-surface/40" />
                <h2 className="text-3xl font-black">{member.name}</h2>
              </div>
              <p className="mt-1 font-mono text-brand-text">{member.external_id}</p>
              <p className="mt-2 text-sm text-brand-text/80">{member.department_name ?? ''} {member.programme ?? ''} {member.year_of_study ?? ''}</p>
              <p className="mt-3 inline-flex items-center gap-1 rounded-full bg-surface/10 px-3 py-1 text-xs font-bold"><ShieldCheck className="h-4 w-4" />{member.passkey_enrolled ? 'Passkey enrolled' : 'Passkey not enrolled yet'}</p>
            </div>
            <div className="rounded-md bg-surface p-3"><QRCodeSVG value={qrValue} size={170} /></div>
          </div>
        </section>
        {org.type === 'institution' && <CourseRegistration code={code} externalId={member.external_id} member={member} />}
        <Card title="My attendance" subtitle="Latest records from the server">
          {data.attendance?.length ? <div className="space-y-2">{data.attendance.slice(0, 20).map((a: any) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-3 py-2">
              <span className="text-sm"><strong className="capitalize">{kindLabel(a.kind)}</strong> · {fmtDateTime(a.timestamp)}</span><StatusBadge status={a.status} />
            </div>))}</div> : <Empty text="No attendance records yet." />}
        </Card>
      </>}
    </div>
  );
}

export function Help() {
  return <div className="mx-auto max-w-3xl space-y-5">
    <h1 className="text-3xl font-black">Help</h1>
    {[
      ['I do not have an invite code', 'Students: search your school name on the registration page and click your institution — no code needed. If your institution has not created its Attendix account yet, ask your admin/lecturer/SUG to set it up with the institution profile code. Staff: ask HR for the organisation invite code.'],
      ['How does an institution create its account?', 'Go to Set up your organisation, choose Institution, enter the institution profile code (NBTE register code for polytechnics/technical institutions; universities search by name and select). Your institution name shows for confirmation before the admin account is created. One institution, one Attendix account — duplicates are refused.'],
      ['My passkey will not enrol', 'Use a current phone browser over HTTPS, with fingerprint/face/PIN enabled on the phone. Registration still saves without a passkey, but sign-in without one is flagged for review.'],
      ['I am inside the hall but blocked for location', 'Allow precise location, move near a window/open area, and retry. Attendix allows 300 metres plus your GPS accuracy; the result shows the measured distance.'],
      ['The session code expired', 'Codes rotate every 30 seconds so a photographed QR dies quickly. Use the fresh code on the lecturer screen.'],
      ['I have no phone with me', 'There are three ways to be marked present: check in on your own device, show your digital ID QR (or printed ID card) for the lecturer/manager to scan with their camera, or ask for a manual bypass. Card scan and bypass require the lecturer/manager to state a reason (no device, injury, app failure…); it is recorded as manual, never silently verified.'],
      ['How do I register my courses / add a carryover?', 'After student registration your curriculum courses are automatically registered for you — review them, drop any you are not taking, then click Register courses to confirm. For a carryover, open Add carryover / borrowed course, choose the previous level and semester, and select the course. You can return anytime through Digital ID & course registration with your school invite code and matric number.'],
      ['An insight flagged me', 'Insights flag possible patterns for human review. They do not prove proxy sign-in and never punish automatically. Your lecturer/manager reviews the evidence and decides.'],
    ].map(([title, text]) => <div key={title}><Card title={title}><p className="text-sm text-ink-secondary">{text}</p></Card></div>)}
  </div>;
}

