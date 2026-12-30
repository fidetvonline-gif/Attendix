import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft, Binary, BrainCircuit, Check, Copy, Cpu, Download, FileText,
  Loader2, MapPin, Printer,
} from 'lucide-react';
import { btnPrimary, btnSecondary } from '@/components/common';

/**
 * Attendix Methodology — complete version 2 technical paper.
 * Modelled on the version 1 scholarly layout (summary cards + academic
 * paper + PDF download), with every claim matched to the built v2 system:
 * Cloudflare Pages/Workers/D1, WebAuthn, 300 m geofence, 30-second rotating
 * codes, deterministic Artificial Intelligence insights, NBTE/NUC data.
 * No invented trial results, journals or accuracy figures.
 */

const CITATION =
  'F. E. Sibe, "Attendix: Artificial Intelligence-Assisted Biometric Attendance System Using WebAuthn, Geofencing and Anomaly Detection," Attendix Technical Report, version 2, Federal Polytechnic, Ukana (case study), 2026. Live system: https://attendixv2.fidetv.online';

const BIBTEX = `@techreport{sibe2026attendix,
  title={Attendix: Artificial Intelligence-Assisted Biometric Attendance
         System Using WebAuthn, Geofencing and Anomaly Detection},
  author={Sibe, Fidelis Emmanuel},
  institution={Federal Polytechnic, Ukana (case study)},
  type={Attendix Technical Report},
  version={2},
  year={2026},
  url={https://attendixv2.fidetv.online/methodology}
}`;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <h2 className="border-b border-line pb-1 font-sans text-base font-bold uppercase tracking-wide text-ink print:border-black print:text-black sm:text-lg">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Sub({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-3 pt-2">
      <h3 className="font-sans text-base font-bold text-brand print:text-black">{title}</h3>
      {children}
    </div>
  );
}

function P({ children, indent = true }: { children: ReactNode; indent?: boolean }) {
  return <p className={`${indent ? 'indent-8 ' : ''}text-justify text-[15px] leading-relaxed sm:text-base`}>{children}</p>;
}

function Eq({ label, lines, note }: { label: string; lines: string[]; note?: string }) {
  return (
    <div className="my-5 overflow-x-auto rounded-md border border-line bg-canvas p-4 text-center print:border-black print:bg-surface">
      <div className="mb-2 font-sans text-[11px] font-bold uppercase tracking-wider text-ink-secondary print:text-black">
        [{label}]
      </div>
      {lines.map((line, i) => (
        <div key={i} className="whitespace-nowrap font-mono text-[13px] font-semibold text-ink print:text-black sm:text-sm">
          {line}
        </div>
      ))}
      {note && <div className="mx-auto mt-2 max-w-lg font-sans text-[11px] leading-relaxed text-ink-secondary print:text-black">{note}</div>}
    </div>
  );
}

function DataTable({ caption, head, rows }: { caption: string; head: string[]; rows: string[][] }) {
  return (
    <figure className="my-5">
      <div className="overflow-x-auto rounded-md border border-line print:border-black">
        <table className="w-full min-w-[520px] border-collapse font-sans text-[13px]">
          <thead>
            <tr className="bg-brand/5 text-left print:bg-surface">
              {head.map((h) => (
                <th key={h} className="border-b border-line px-3 py-2 font-bold text-ink print:border-black print:text-black">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="align-top">
                {row.map((cell, j) => (
                  <td key={j} className="border-b border-line px-3 py-2 text-ink-secondary print:border-black print:text-black">{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <figcaption className="mt-2 text-center font-sans text-xs italic text-ink-secondary print:text-black">{caption}</figcaption>
    </figure>
  );
}

function FlowBox({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="w-full max-w-xl rounded-md border border-line bg-surface px-4 py-3 text-center print:border-black print:bg-surface">
      <div className="font-sans text-sm font-black text-ink print:text-black">{title}</div>
      <div className="mt-0.5 font-sans text-xs leading-relaxed text-ink-secondary print:text-black">{detail}</div>
    </div>
  );
}

function Arrow() {
  return <div aria-hidden className="font-sans text-lg font-black leading-none text-ink-secondary print:text-black">↓</div>;
}

const SUMMARY_CARDS = [
  {
    icon: Binary,
    title: '1. Cryptographic Identity Verification',
    text: 'FIDO2 WebAuthn passkeys replace shared passwords and photographed barcodes. The phone generates an asymmetric key pair; the private key never leaves the device, and every sign-in is a fresh challenge–response signature verified on the server.',
    label: 'Verification formulation',
    formula: 'Verify_Kpub(Signature, Challenge ∥ clientData) ≡ True',
  },
  {
    icon: MapPin,
    title: '2. Geodesic Attendance Gating',
    text: 'Physical presence is evaluated with the Haversine great-circle distance between the member device and the session or workplace anchor, against a 300-metre radius plus the reported GPS accuracy, computed server-side.',
    label: 'Haversine formula',
    formula: 'd = 2R · arcsin(√(sin²(Δφ/2) + cos φ₁ · cos φ₂ · sin²(Δλ/2)))',
  },
  {
    icon: BrainCircuit,
    title: '3. Artificial Intelligence Analytics',
    text: 'A deterministic anomaly and analytics engine studies attendance history — same-device patterns, possible proxy pairs, geofence-edge drift, low attendance and turnout — and flags possible patterns with cited evidence for human review. It never claims proof and never punishes automatically.',
    label: 'Decision formulation',
    formula: 'Signals → risk score (0–100) → verified / flagged / blocked',
  },
  {
    icon: Cpu,
    title: '4. Cloud-Native Ecosystem',
    text: 'React frontend on Cloudflare Pages, a Workers API enforcing every rule server-side, and a Cloudflare D1 database. One shared verification core serves two interfaces: institutions and companies/parastatals, grounded in official NBTE and NUC data.',
    label: 'Infrastructure core',
    formula: 'Cloudflare Pages + Workers API + D1 (SQLite)',
  },
];

export function Methodology() {
  const [tab, setTab] = useState<'paper' | 'summary'>('paper');
  const [copied, setCopied] = useState<'citation' | 'bibtex' | null>(null);
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState('');

  const copy = async (text: string, kind: 'citation' | 'bibtex') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setTimeout(() => setCopied(null), 2000);
    } catch { /* clipboard unavailable; text remains selectable */ }
  };

  const downloadPdf = async () => {
    setGenerating(true);
    setProgress('Preparing PDF…');
    try {
      const element = document.getElementById('academic-paper');
      if (!element) throw new Error('paper element missing');
      // Existing dependencies only, loaded on demand so the page stays light.
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
        import('html2canvas'),
        import('jspdf'),
      ]);
      setProgress('Rendering pages…');
      const canvas = await html2canvas(element, {
        scale: 2,
        useCORS: true,
        backgroundColor: getComputedStyle(document.documentElement).getPropertyValue('--bg-surface').trim(),
        logging: false,
        onclone: (clonedDoc) => {
          const clone = clonedDoc.getElementById('academic-paper');
          if (clone) {
            clone.style.backgroundColor = getComputedStyle(document.documentElement).getPropertyValue('--bg-surface').trim();
            clone.style.boxShadow = 'none';
            clone.style.borderRadius = '0px';
          }
        },
      });
      setProgress('Binding PDF…');
      const imgWidth = 210; // A4 width in mm
      const pageHeight = 295; // A4 height in mm
      const imgHeight = (canvas.height * imgWidth) / canvas.width;
      const pdf = new jsPDF('p', 'mm', 'a4');
      let position = 0;
      let heightLeft = imgHeight;
      pdf.addImage(canvas, 'PNG', 0, position, imgWidth, imgHeight, undefined, 'FAST');
      heightLeft -= pageHeight;
      while (heightLeft > 0) {
        position = heightLeft - imgHeight;
        pdf.addPage();
        pdf.addImage(canvas, 'PNG', 0, position, imgWidth, imgHeight, undefined, 'FAST');
        heightLeft -= pageHeight;
      }
      pdf.save('Attendix_Scientific_Methodology.pdf');
    } catch {
      // Honest fallback: the print view produces the same document.
      window.print();
    } finally {
      setGenerating(false);
      setProgress('');
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 print:max-w-none">
      <style>{`
        @media print {
          header, footer { display: none !important; }
          body { background: var(--bg-surface) !important; }
          main { padding: 0 !important; max-width: none !important; }
          #academic-paper { box-shadow: none !important; border: none !important; border-radius: 0 !important; padding: 0 !important; }
          #academic-paper p, #academic-paper li { font-family: "Times New Roman", Times, serif; font-size: 11pt; line-height: 1.5; }
          #academic-paper h1, #academic-paper h2, #academic-paper h3 { font-family: "Times New Roman", Times, serif; color: var(--text-primary) !important; }
        }
      `}</style>

      {/* Web-only heading / controls */}
      <div className="flex flex-col gap-4 border-b border-line pb-6 print:hidden md:flex-row md:items-center md:justify-between">
        <div>
          <Link to="/help" className="mb-2 inline-flex items-center gap-1 text-sm font-semibold text-ink-secondary hover:text-brand-hover">
            <ArrowLeft className="h-4 w-4" /> Back to Help
          </Link>
          <h1 className="flex items-center gap-2 text-3xl font-black tracking-tight text-ink">
            <FileText className="h-8 w-8 text-ink-secondary" /> Research Methodology
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Complete version 2 technical paper: how Attendix verifies who signed in, where, when — and how it analyses the record.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex rounded-md bg-canvas p-1" role="tablist" aria-label="Methodology view">
            <button
              role="tab" aria-selected={tab === 'paper'} onClick={() => setTab('paper')}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${tab === 'paper' ? 'bg-surface text-brand shadow-sm' : 'text-ink-secondary hover:text-ink'}`}
            >
              Academic Paper
            </button>
            <button
              role="tab" aria-selected={tab === 'summary'} onClick={() => setTab('summary')}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${tab === 'summary' ? 'bg-surface text-brand shadow-sm' : 'text-ink-secondary hover:text-ink'}`}
            >
              Methodology Summary
            </button>
          </div>
          <button onClick={downloadPdf} disabled={generating} className={btnPrimary}>
            {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            {generating ? (progress || 'Compiling…') : 'Download Academic PDF'}
          </button>
          <button onClick={() => window.print()} className={btnSecondary}>
            <Printer className="h-4 w-4" /> Print
          </button>
        </div>
      </div>

      {tab === 'summary' && (
        <div className="grid gap-6 print:hidden md:grid-cols-2">
          {SUMMARY_CARDS.map((card) => (
            <div key={card.title} className="rounded-lg border border-line bg-surface p-6 shadow-none">
              <div className="mb-4 w-fit rounded-md bg-canvas p-3 text-ink-secondary">
                <card.icon className="h-6 w-6" />
              </div>
              <h3 className="text-xl font-bold text-ink">{card.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary">{card.text}</p>
              <div className="mt-4 overflow-x-auto rounded-md border border-line bg-canvas p-4">
                <span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-ink-secondary">{card.label}</span>
                <span className="whitespace-nowrap font-mono text-xs font-semibold text-brand">{card.formula}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Academic paper */}
      <article
        id="academic-paper"
        className={`${tab === 'summary' ? 'hidden print:block' : 'block'} rounded-lg border border-line bg-surface p-6 shadow-none sm:p-10 md:p-14 print:bg-surface`}
      >
        <div className="space-y-4 border-b border-line pb-10 text-center print:border-black">
          <p className="font-mono text-[11px] font-bold uppercase tracking-widest text-ink-secondary print:text-black">
            Technical Report · Attendix Version 2 · Biometric Attendance &amp; Artificial Intelligence Analytics
          </p>
          <h1 className="mx-auto max-w-4xl font-serif text-2xl font-bold leading-tight text-ink print:text-black md:text-[34px]">
            Attendix: Artificial Intelligence-Assisted Biometric Attendance System Using WebAuthn, Geofencing and Anomaly Detection
          </h1>
          <div className="space-y-1 pt-2">
            <p className="font-serif text-base font-semibold text-ink print:text-black">Fidelis Emmanuel Sibe</p>
            <p className="font-serif text-sm italic text-ink-secondary print:text-black">
              Web Developer / Digital Technologist · Case study: Federal Polytechnic, Ukana, Akwa Ibom State, Nigeria
            </p>
            <p className="font-mono text-xs text-ink-secondary print:text-black">
              Live system: attendixv2.fidetv.online · NBTE profile code 100253
            </p>
          </div>
        </div>

        <div className="border-b border-line py-8 print:border-black">
          <div className="space-y-3 rounded-md border border-line bg-canvas px-5 py-6 print:border-none print:bg-surface print:p-0 md:px-8">
            <h2 className="text-center font-sans text-sm font-bold uppercase tracking-widest text-ink-secondary print:text-black">Abstract</h2>
            <P>
              Attendance records in Nigerian tertiary institutions are still commonly taken on paper or by roll call.
              Such records are slow to compile, easy to lose or alter, and open to proxy sign-in, in which one student
              signs for an absent colleague. Dedicated fingerprint terminals address identity but require hardware to be
              bought, powered and maintained in every classroom. This report presents <strong>Attendix</strong>, a
              web-based biometric attendance system that requires no special device: each member signs in with the
              fingerprint or face passkey already built into their own phone, through the FIDO2 Web Authentication
              (WebAuthn) standard. Physical presence is verified by a 300-metre GPS geofence evaluated with the
              Haversine formula on the server; session control uses rotating 30-second codes and QR codes; and a
              deterministic Artificial Intelligence analytics layer studies attendance history and flags possible proxy
              patterns and low-attendance risks, with cited evidence, for human review. Registration is grounded in
              official data: institutions create accounts with their NBTE or NUC profile code, preventing duplicate
              institution accounts, and students select approved departments, programmes, levels and NBTE curriculum
              courses, including carryover and borrowed courses. One shared verification core serves two interfaces —
              institutions (departments, courses, sessions) and companies/parastatals (units, teams, shifts,
              check-in/check-out) — hosted on Cloudflare Pages with a Workers API and D1 database. The case-study
              institution is Federal Polytechnic, Ukana. Attendix demonstrates that verifiable attendance — who, where
              and when — can be achieved with devices members already own, at little or no hardware cost, while
              keeping final judgement with the lecturer or manager.
            </P>
            <p className="pt-1 font-serif text-[13px] italic text-ink-secondary print:text-black">
              <strong className="mr-1 font-sans text-xs font-bold not-italic text-ink print:text-black">Keywords—</strong>
              Biometric Attendance; WebAuthn; Passkeys; Geofencing; Haversine Formula; QR Codes; Anomaly Detection;
              Artificial Intelligence Analytics; NBTE; NUC; Cloudflare.
            </p>
          </div>
        </div>

        <div className="space-y-12 pt-10 font-serif text-ink print:text-black">
          <Section title="I. Introduction and Problem Formulation">
            <P>
              Attendance is not a clerical detail. In tertiary institutions it feeds examination eligibility,
              continuous assessment and academic planning; in companies and government parastatals it feeds payroll
              and accountability. Where the record is a paper sheet passed around a hall, three weaknesses follow.
              First, identity is asserted, not verified: a name and a signature can be written by anyone, which is
              precisely the proxy sign-in problem. Second, presence is not established: a sheet signed in a hostel
              looks identical to one signed in the lecture hall. Third, analysis is manual: percentages, absentee
              lists and patterns are compiled by hand, usually at the end of the semester when intervention is too late.
            </P>
            <P>
              Digital forms and static QR codes remove the paper but keep the weaknesses: a form link or a photographed
              QR code can be shared with an absent colleague. Dedicated biometric terminals verify identity strongly,
              but at a cost structure many institutions cannot sustain — a device per classroom, power, maintenance,
              queues at the door and hygiene concerns on shared sensors.
            </P>
            <P>
              Attendix formulates attendance as the conjunction of four independently checked signals — <strong>who</strong> (a
              WebAuthn passkey assertion from the member&apos;s own device), <strong>where</strong> (GPS distance from the venue
              anchor within a 300-metre geofence), <strong>when / which session</strong> (a rotating 30-second session code) and{' '}
              <strong>how</strong> (device signal, duplicate and pattern checks scored by a server-side rule engine). No single
              signal is trusted alone, every attempt is recorded with its reasons, and borderline cases are flagged
              for a human rather than silently accepted or rejected. Members without a phone are not excluded: the
              lecturer scans the member&apos;s personal ID QR code and confirms physical presence, recorded as a manual,
              audited entry with a required reason.
            </P>
          </Section>

          <Section title="II. System Architecture">
            <P>
              Attendix version 2 is a full-stack web application on Cloudflare. The frontend is a React and TypeScript
              single-page application built with Vite and hosted on Cloudflare Pages. All attendance rules are
              enforced by a Workers API (Pages Functions) — the browser is never trusted to decide verification —
              and data is stored in Cloudflare D1, a serverless SQLite database whose schema is versioned through
              migrations. Institution and programme reference data (NBTE/NUC) ships as static JSON with the site and
              is lazy-loaded, so registration search works without a database round-trip for every keystroke.
            </P>
            <figure className="my-6 flex flex-col items-center gap-2">
              <FlowBox title="Member / Staff Browser (phone or computer)" detail="Passkey prompt · GPS location · QR camera scan · device signal" />
              <Arrow />
              <FlowBox title="React + TypeScript Frontend — Cloudflare Pages" detail="Institution interface · Company/parastatal interface · NBTE/NUC reference data (static JSON)" />
              <Arrow />
              <FlowBox title="Workers API — server-side rule engine" detail="WebAuthn verification · Haversine geofence · rotating-code check · risk scoring · role authorisation · audit log" />
              <Arrow />
              <FlowBox title="Cloudflare D1 Database" detail="Organisations · members · courses/enrollments · sessions · attendance · credentials · insights · audit log" />
              <figcaption className="mt-2 max-w-xl text-center font-sans text-xs italic text-ink-secondary print:text-black">
                <strong>Fig. 1.</strong> Attendix version 2 architecture. The browser collects signals; the Workers API
                verifies every signal and writes the decision, with reasons, to D1.
              </figcaption>
            </figure>
            <P>
              The organisation type chosen at setup — <em>institution</em> or <em>company</em> — selects the interface,
              terminology, navigation and reports from one shared core. Institutions work with departments, approved
              programmes, course registration and lecturer sessions; companies and parastatals work with units,
              teams, shifts and check-in/check-out with late marking and a monthly payroll-ready summary. The
              verification pipeline, Artificial Intelligence insights and audit log are common to both.
            </P>
          </Section>

          <Section title="III. Identity Verification Methodology (WebAuthn)">
            <P>
              Attendix never collects or stores fingerprint or face data. It uses WebAuthn, the W3C standard behind
              passkeys, in which the member&apos;s device generates an asymmetric key pair inside its secure hardware
              or keychain. The private key remains on the device and is unlocked locally by fingerprint, face or
              device PIN; only the public key and credential identifier are stored by Attendix.
            </P>
            <Eq
              label="Equation 1: Credential Registration"
              lines={['(K_pub, K_priv) = KeyGenerate(member device authenticator)']}
              note="K_pub is stored against the member record; K_priv never leaves the device. No biometric template is transmitted or stored."
            />
            <P>
              At sign-in the server issues a fresh random challenge. The device signs the challenge together with the
              client data after the member passes the local biometric prompt, and the Workers API verifies the
              assertion against the stored public key. Verification checks the challenge, the origin, the relying-party
              ID hash, the user-verification flag and the signature counter, which must increase between assertions —
              a counter that fails to increase indicates a possible cloned authenticator and is rejected. Both ES256
              (ECDSA P-256) and RS256 (RSA) credentials are supported, covering current Android and iOS devices.
            </P>
            <Eq
              label="Equation 2: Challenge–Response Verification"
              lines={[
                'S = Sign_Kpriv(Challenge ∥ clientDataJSON)',
                'Verify_Kpub(S, Challenge ∥ clientDataJSON) ≡ True',
              ]}
              note="A recorded assertion cannot be replayed: each challenge is single-use, and the signature binds the challenge, origin and relying party."
            />
            <P>
              Registration still saves if a member cannot enrol a passkey on their device, but sign-in without a
              verified passkey carries risk points and is flagged for review (Section VI). This keeps the system
              usable on older devices without pretending the identity signal is equally strong.
            </P>
          </Section>

          <Section title="IV. Geofencing Methodology (Haversine Distance)">
            <P>
              Identity alone does not prove presence: a student could complete a biometric prompt from a hostel.
              Attendix therefore evaluates physical presence at the moment of sign-in. The session anchor is the
              lecturer&apos;s location when the session starts (or the team workplace location for staff check-in); the member
              device reports its GPS coordinates and accuracy; and the server computes the great-circle distance
              between the two points with the Haversine formula.
            </P>
            <Eq
              label="Equation 3: Haversine Geodesic Distance"
              lines={[
                'a = sin²(Δφ / 2) + cos φ₁ · cos φ₂ · sin²(Δλ / 2)',
                'c = 2 · arctan2( √a, √(1 − a) )',
                'd = R · c',
              ]}
              note="φ = latitude, λ = longitude (radians); Δφ and Δλ are the differences between member and anchor; R = 6,371,000 m, the mean Earth radius. Distance d is in metres and is computed server-side from the reported coordinates."
            />
            <Eq
              label="Equation 4: Geofence Gating Condition"
              lines={['d ≤ τ + accuracy,   τ = 300 m (default radius)']}
              note="τ is the organisation/session radius (300 m by default); accuracy is the GPS accuracy reported by the device, so a member genuinely inside the venue is not rejected for sensor error alone. Low accuracy (> 100 m) adds risk points instead of a hard rejection."
            />
            <P>
              The measured distance, radius and accuracy are stored with every attendance record, and a blocked
              attempt reports the measured distance to the member. The 300-metre default reflects large Nigerian
              campuses and lecture complexes: tight enough that a hostel sign-in fails, wide enough that GPS drift
              inside a hall does not punish honest students. Repeated sign-ins near the edge of the radius are
              surfaced by the analytics layer as a review prompt, not an accusation (Section VII).
            </P>
          </Section>

          <Section title="V. Session Control: Rotating Codes and the No-Device Path">
            <P>
              A session is opened by the lecturer for a course, from the lecturer&apos;s location. The system derives a
              six-digit session code from a per-session secret and the current 30-second time window using
              HMAC-SHA-256; the live board displays the code and a QR code that rotates with it. Only the current and
              immediately previous windows validate, allowing for time skew and scanning delay. A photographed QR
              code therefore dies within about a minute, and the code proves the member is responding to the live
              session, not to a forwarded image.
            </P>
            <Eq
              label="Equation 5: Rotating Session Code"
              lines={[
                'window = floor(unix_time / 30)',
                'code = HMAC_SHA256(session_secret, window) mod 1,000,000',
              ]}
              note="The secret never leaves the server. Codes are six digits, zero-padded; validation accepts the current and previous 30-second windows only."
            />
            <P>
              Members without a device use the personal-QR path. Every registered member has a digital ID with a
              personal QR code, which can be printed. The lecturer or manager scans it, confirms they physically saw
              the member, and enters a reason; the record is stored as <em>manual</em> with a risk score and an audit
              entry — never silently verified. Inclusion is preserved, but the weaker signal is labelled as such in
              every report and insight.
            </P>
          </Section>

          <Section title="VI. Risk Scoring and Decision Methodology">
            <P>
              Each sign-in attempt is evaluated by a pure, unit-tested rule engine on the server. Hard rules block the
              attempt outright; soft signals add risk points; and the total decides between <em>verified</em> and{' '}
              <em>flagged</em> for human review. Every attempt — verified, flagged or blocked — is stored with its
              reasons, distance, device-signal hash and passkey status, and written to the audit log.
            </P>
            <DataTable
              caption="Table I. Hard rules: any one blocks the attempt (risk score 100), with the reason shown to the member."
              head={['Hard rule', 'Condition']}
              rows={[
                ['Session not live', 'The lecturer has not opened, or has ended, the session.'],
                ['Expired / invalid code', 'Rotating code outside the current and previous 30-second windows.'],
                ['Not registered', 'Member is not enrolled in the course (or assigned to the team).'],
                ['Duplicate', 'Member already has a verified, flagged or manual record in the session.'],
                ['Outside geofence', 'Haversine distance > 300 m radius + reported GPS accuracy.'],
              ]}
            />
            <DataTable
              caption="Table II. Soft signals and risk points. A total of 40 or more flags the record for lecturer/manager review; below 40 it is verified. Manual entries score 40 by construction."
              head={['Signal', 'Points', 'Interpretation']}
              rows={[
                ['Same device, another member', '+60', 'Device already signed in for a different member in this session — the classic proxy pattern, or a shared phone.'],
                ['Impossible travel', '+50', 'Signed in at a distant venue very recently.'],
                ['Passkey not verified', '+40', 'No fingerprint/face assertion — identity signal is weak.'],
                ['Sign-in burst', '+30', 'Three or more sign-ins from one device within one minute.'],
                ['New device', '+25', 'Device signal differs from the member’s known device.'],
                ['Low location accuracy', '+15', 'GPS accuracy worse than 100 m.'],
              ]}
            />
            <P>
              The device signal itself is never stored raw: the browser sends a device signal string and the server
              stores only its SHA-256 hash, sufficient for same-device and known-device comparisons without building
              a device fingerprint database. Flagged records appear in a review queue where the lecturer or manager
              accepts or rejects with a note; the decision and reviewer are recorded. No record is deleted or
              punished automatically at any score.
            </P>
          </Section>

          <Section title="VII. Artificial Intelligence Analytics Methodology">
            <P>
              The analytics layer is deterministic and evidence-cited: every insight is computed from the
              organisation&apos;s own attendance rows by documented rules, cites the record, member and session
              identifiers behind it, and uses <em>possible/review</em> wording. It does not claim proof of proxy sign-in
              and triggers no automatic sanction. An optional server-side language model (Gemini) may reword anomaly
              summaries when configured; model-worded insights are labelled as such in the interface, and without a
              key the deterministic summaries are shown, labelled deterministic. Numbers are always computed from the
              database, never generated by a model.
            </P>
            <Sub title="A. Anomaly detection over attendance history">
              <DataTable
                caption="Table III. Anomaly patterns, thresholds and severity. Blocked attempts are excluded; patterns require repetition across sessions so a single coincidence does not raise an insight."
                head={['Pattern', 'Rule', 'Severity']}
                rows={[
                  ['Same device, several members', 'One device-signal hash signed in for ≥ 2 members across ≥ 2 sessions.', 'Review; urgent at ≥ 4 sessions'],
                  ['Possible proxy pair', 'Two members sign in within 60 seconds of each other in ≥ 3 shared sessions.', 'Review'],
                  ['Geofence-edge drift', '≥ 75% of a member’s sign-ins (≥ 4 records) fall between 80% of the radius and radius + 50 m.', 'Info'],
                  ['Sudden behaviour change', 'Attendance ≤ 25% in the first half of sessions and ≥ 90% in the second half (≥ 6 sessions).', 'Info'],
                  ['Time clustering', 'Sign-in minutes fall within a ≤ 2-minute band across ≥ 5 sessions.', 'Info'],
                ]}
              />
            </Sub>
            <Sub title="B. Attendance analytics insights">
              <P>
                Alongside anomalies, the engine reports the operational picture lecturers and managers act on:
                flagged records awaiting review; students below 50% attendance for their enrolled courses (possible
                follow-up) and students at 75% or above; staff with no recent check-in and late check-in rates;
                courses or teams with turnout below 50%; sessions left open more than 12 hours; an overall attendance
                summary with status breakdown; recent-activity trends (7- and 30-day windows); and a signal-coverage
                note when manual or device-less records dominate — because the absence of anomaly insights under weak
                signals is limited evidence, not proof that no proxy sign-in occurred. With no data, the panel says so
                honestly instead of inventing a summary. Repeat views replace the previous undismissed insight set, and
                dismissed insights stay dismissed.
              </P>
            </Sub>
          </Section>

          <Section title="VIII. Institution and Programme Data Methodology (NBTE / NUC)">
            <P>
              Attendance integrity begins at registration: the institution, department, programme and courses must be
              real. Attendix grounds registration in official Nigerian regulator data rather than free-text entry.
              Institutions create their account with their institution profile code — the NBTE register code for
              polytechnics and technical institutions (Federal Polytechnic, Ukana is 100253); universities select by
              name from the NUC list. The institution name, type, ownership and state are shown for confirmation
              before the admin account is created, and one Attendix organisation per profile code and regulator is
              enforced server-side with a unique database index: duplicate institution accounts are refused, and
              students who search for an institution that has not yet registered are told so clearly.
            </P>
            <DataTable
              caption="Table IV. Reference-data coverage shipped with Attendix version 2, harvested from the NBTE digital register and NUC publications. Coverage is stated as harvested; gaps fall back honestly and are labelled in the interface."
              head={['Dataset', 'Coverage', 'Source']}
              rows={[
                ['NBTE institutions', '3,668 institutions (all types in the register)', 'NBTE digital register'],
                ['Accredited programmes', '5,166 programmes across all 208 polytechnics', 'NBTE digital register'],
                ['NUC universities', '355 approved universities (federal, state, private)', 'National Universities Commission'],
                ['University programmes', 'Accreditation rows for 169 universities', 'NUC accreditation publications'],
                ['NBTE curriculum courses', '742 courses across 20 programmes (ND/HND), plus 44 Federal Polytechnic, Ukana-only uploaded courses', 'NBTE Curriculum and Course Specifications; institution upload'],
              ]}
            />
            <P>
              The student flow follows the regulator structure: search the school name and click the institution, then
              approved department, approved programme with accreditation status, level by programme type (ND1/ND2,
              HND1/HND2, or 100–500 Level for universities), session and semester, then registered courses. Where NBTE
              curriculum courses are sourced, they are pre-selected for the student to confirm; otherwise institution
              courses are offered and labelled as such — courses are never invented. Selected curriculum courses
              find-or-create real course records (code, credit units, source) and enrollments, deduplicated across
              students.
            </P>
            <P>
              Course registration continues after sign-up. Curriculum courses arrive as <em>pre-registered</em>; the
              student reviews them, drops or adds, sees total credit units, and clicks <em>Register courses</em> to
              confirm. For carryover, the student chooses the previous level and semester and adds those curriculum
              courses marked <em>carryover</em>, or borrows an institution course marked <em>borrowed</em>; staff see the
              flag in the Student Register, where they can view the student ID and QR code, edit details, drop one or
              all courses, assign another course, or delete the record. Lecturers can also bulk-upload departmental
              courses: select the department, download a CSV template with the department pre-filled, upload the
              filled file, preview per-row validation (ready, duplicate-skip, invalid with reasons), and import —
              duplicates by course code within the institution are skipped, never overwritten, up to 500 rows per
              import, audit-logged.
            </P>
          </Section>

          <Section title="IX. Data Model, Roles and Audit Methodology">
            <P>
              The D1 schema is organised around the organisation. Core entities are: <em>organisations</em> (type,
              geofence radius, invite code, NBTE/NUC profile code), <em>users</em> (staff accounts), <em>members</em>{' '}
              (students/staff with programme, level, session and institution fields), <em>departments</em>,{' '}
              <em>courses</em> (code, credit units, source), <em>enrollments</em> (status: pre-registered, registered,
              carryover or borrowed), <em>teams</em> and <em>team_members</em> for the company interface, <em>sessions</em>{' '}
              (course, anchor location, code secret, live state), <em>attendance</em> (status, risk score, reasons,
              distance, device-signal hash, passkey flag, reviewer), <em>webauthn_credentials</em> and{' '}
              <em>webauthn_challenges</em>, <em>ai_insights</em> and <em>audit_log</em>. Schema changes ship as numbered
              migrations; the API falls back gracefully until a migration is applied, so deploys never break
              registration.
            </P>
            <P>
              Access is role-based and enforced server-side on every request: administrators manage structure and
              staff accounts; lecturers run sessions and review flags for their courses; managers run teams and
              check-in review; members act only on their own registration, ID and sign-in. Organisation scoping is
              applied in the API queries themselves, so one institution cannot read another&apos;s records. The audit
              log records meaningful actions with actor name and role — logins (including failed attempts on existing
              accounts), organisation and profile-code linking, member registration, passkey enrolment, course
              registration and carryover additions, session start/end, check-in/manual/review decisions,
              bulk imports, insight dismissals and report exports — with names and codes in the details, never
              passwords or secrets. Audit failures never break the main action, and the log is searchable and
              filterable by category.
            </P>
          </Section>

          <Section title="X. Security and Privacy Methodology">
            <P>
              Staff passwords are hashed with PBKDF2-HMAC-SHA-256 at 100,000 iterations with a per-password salt;
              plaintext passwords are never stored or logged. Staff sessions use a signed (HS256) token in an
              HttpOnly, Secure, SameSite=Lax cookie with a 12-hour lifetime, so session tokens are not readable by
              page scripts. Member identity rests on WebAuthn as described in Section III: no biometric data, and no
              reusable secret, is held by the server. Device signals are stored only as SHA-256 hashes; location is
              recorded as the coordinates, accuracy and computed distance of the sign-in event itself, not as
              continuous tracking. API secrets (session secret, optional language-model key) live only in server-side
              configuration; the frontend bundle contains no secrets. Authorisation, geofence, code validity,
              enrollment and duplicate checks are all re-evaluated server-side for every attempt, so a modified
              browser cannot manufacture a verified record.
            </P>
          </Section>

          <Section title="XI. Testing and Validation">
            <P>
              The decision logic is deliberately pure and unit-testable: the rule engine, Haversine distance, anomaly
              detection, analytics insights, NBTE/NUC data helpers and CSV course-import validation are exercised
              directly, and API integration tests run the real Workers API against the real migrations, including
              graceful behaviour before a migration is applied. At the time of writing the suite contains 50
              automated tests, all passing, alongside TypeScript type checking and a production build; deployments
              are verified live (health endpoint, bundle, key routes and institution resolution) before being
              reported as working. This report claims no field-trial statistics: adoption and measured impact belong
              to the pilot stage, and the methodology is written so that a pilot can measure proxy attempts blocked,
              flagged-record outcomes and attendance completeness against the previous manual record.
            </P>
          </Section>

          <Section title="XII. Case Study: Federal Polytechnic, Ukana">
            <P>
              Federal Polytechnic, Ukana, in Essien Udim Local Government Area of Akwa Ibom State, is the case-study
              institution. It appears in the NBTE register under profile code 100253 with 45 accredited programmes,
              including ND Computer Science and HND programmes in Software and Web Development and Networking and
              Cloud Computing. In the Attendix deployment, the institution account is linked to profile code 100253,
              so no duplicate Ukana account can be created and students searching the school name resolve directly to
              it. A Computer Science student registers by selecting the department and programme, level (for example
              ND1), session and semester, and confirming the NBTE curriculum courses; a lecturer opens a session from
              the hall, students sign in with passkey and geolocation against the rotating QR code, a student without
              a phone is marked present by personal-QR scan with a reason, and the lecturer reviews any flagged
              record on the live board. Artificial Intelligence insights then summarise attendance and flag possible
              proxy patterns for review. The same deployment pattern — profile-code account, regulator-grounded
              registration, four-signal sign-in, evidence-cited insights — is what other institutions adopt.
            </P>
          </Section>

          <Section title="XIII. Limitations and Future Work">
            <ul className="list-disc space-y-2 pl-6 text-[15px] leading-relaxed sm:text-base">
              <li>Passkey sign-in needs a smartphone with fingerprint, face or PIN unlock and internet access; the personal-QR manual path covers members without a device, at a deliberately weaker, labelled signal strength.</li>
              <li>GPS accuracy varies by device and building; the radius-plus-accuracy rule and flag review absorb borderline cases, but indoor positioning remains an approximation, not a survey measurement.</li>
              <li>Profile-code ownership is first-claim: there is no regulator verification API, so a wrong first claim of an institution code would need manual correction, after which duplicate claims are refused.</li>
              <li>Reference-data coverage is partial by design and labelled: accredited programmes are harvested for all 208 polytechnics, university programme rows cover 169 of 355 universities, and NBTE curriculum courses cover 20 programmes so far (plus Federal Polytechnic, Ukana-only uploads); the harvester extends coverage without code changes.</li>
              <li>Student self-service course actions use the invite/school code plus matric number, consistent with the digital ID lookup; passkey-gating self-service is a planned hardening step.</li>
              <li>Future work: measured pilot evaluation with a beneficiary institution, wider curriculum coverage, offline-tolerant sign-in queuing, and regulator data feeds if NBTE/NUC publish official APIs.</li>
            </ul>
          </Section>

          <Section title="XIV. Conclusion">
            <P>
              Attendix answers the proxy-attendance problem by verifying four signals together — WebAuthn identity on
              the member&apos;s own phone, Haversine geofencing at 300 metres, rotating 30-second session codes, and
              device/pattern risk scoring — and by grounding registration in official NBTE and NUC institution,
              programme and curriculum data. Artificial Intelligence analytics turn the resulting record into
              evidence-cited review prompts rather than silent judgements, and the audit log makes every decision
              accountable. Because no dedicated hardware is required and the same core serves institutions and
              companies/parastatals, the methodology is adoptable at little or no hardware cost, with Federal
              Polytechnic, Ukana as the working case study.
            </P>
          </Section>

          <Section title="References">
            <ol className="list-decimal space-y-2.5 pl-6 font-sans text-[13px] leading-relaxed text-ink-secondary print:text-black">
              <li>World Wide Web Consortium (W3C), “Web Authentication: An API for accessing Public Key Credentials — Level 3,” W3C Recommendation. https://www.w3.org/TR/webauthn-3/</li>
              <li>FIDO Alliance, “Passkeys” — FIDO2/WebAuthn passwordless authentication overview. https://fidoalliance.org/passkeys/</li>
              <li>R. W. Sinnott, “Virtues of the Haversine,” <em>Sky and Telescope</em>, vol. 68, no. 2, p. 159, 1984.</li>
              <li>National Board for Technical Education (NBTE), Digital Register of Institutions and Accredited Programmes. https://www.digitalnbte.nbte.gov.ng/Public/Institutions</li>
              <li>National Board for Technical Education (NBTE), Curriculum and Course Specifications for ND/HND programmes. https://www.nbte.gov.ng/</li>
              <li>National Universities Commission (NUC), Approved Universities and Accreditation Publications. https://www.nuc.edu.ng/</li>
              <li>Cloudflare, “Workers” and “Pages” documentation. https://developers.cloudflare.com/workers/ · https://developers.cloudflare.com/pages/</li>
              <li>Cloudflare, “D1 — serverless SQL database” documentation. https://developers.cloudflare.com/d1/</li>
              <li>IETF RFC 8018, “PKCS #5: Password-Based Cryptography Specification Version 2.1” (PBKDF2). https://www.rfc-editor.org/rfc/rfc8018</li>
              <li>IETF RFC 2104, “HMAC: Keyed-Hashing for Message Authentication.” https://www.rfc-editor.org/rfc/rfc2104</li>
            </ol>
          </Section>
        </div>

        {/* Citation block (web only) */}
        <div className="mt-12 space-y-4 rounded-md border border-line bg-canvas p-6 print:hidden">
          <div className="text-sm font-bold text-brand">Cite this report</div>
          <div className="relative rounded-xl border border-line bg-surface p-4 pr-12 font-serif text-[13px] leading-relaxed text-ink-secondary">
            {CITATION}
            <button
              onClick={() => copy(CITATION, 'citation')} aria-label="Copy citation"
              className="absolute right-2 top-2 rounded-lg p-1.5 text-ink-secondary hover:text-brand-hover"
            >
              {copied === 'citation' ? <Check className="h-4 w-4 text-present-text" /> : <Copy className="h-4 w-4" />}
            </button>
          </div>
          <div className="relative overflow-x-auto rounded-xl border border-line bg-surface p-4 pr-12">
            <pre className="whitespace-pre font-mono text-[11px] leading-normal text-ink-secondary">{BIBTEX}</pre>
            <button
              onClick={() => copy(BIBTEX, 'bibtex')} aria-label="Copy BibTeX"
              className="absolute right-2 top-2 rounded-lg p-1.5 text-ink-secondary hover:text-brand-hover"
            >
              {copied === 'bibtex' ? <Check className="h-4 w-4 text-present-text" /> : <Copy className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </article>
    </div>
  );
}
