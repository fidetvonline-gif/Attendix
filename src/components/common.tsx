import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Clock3, Loader2, ShieldAlert, XCircle } from 'lucide-react';
import { parseReasons } from '@/lib/device';

export const inputCls = 'w-full rounded-md border border-line bg-surface px-4 py-3 text-sm font-medium shadow-sm outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/15';
export const labelCls = 'block text-xs font-bold uppercase tracking-wide text-ink-secondary mb-1.5';
export const btnPrimary = 'inline-flex items-center justify-center gap-2 rounded-md bg-brand px-5 py-3 text-sm font-bold text-brand-text transition hover:bg-brand-hover hover: disabled:translate-y-0 disabled:opacity-50 disabled:cursor-not-allowed';
export const btnSecondary = 'inline-flex items-center justify-center gap-2 rounded-md border border-line bg-surface px-5 py-3 text-sm font-bold text-ink shadow-sm transition hover:border-line hover:bg-brand-soft disabled:translate-y-0 disabled:opacity-50';
export const btnDanger = 'inline-flex items-center justify-center gap-2 rounded-md border border-absent bg-absent-bg px-4 py-2.5 text-sm font-bold text-absent-text transition hover:bg-absent-bg disabled:opacity-50';

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className={labelCls}>{label}</span>{children}</label>;
}
export function Card({ title, subtitle, children, action }: { title?: string; subtitle?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="rounded-lg border border-line bg-surface p-6 shadow-none transition hover: hover:shadow-none">
      {(title || action) && <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>{title && <h2 className="text-xl font-black tracking-tight text-ink">{title}</h2>}{subtitle && <p className="mt-0.5 text-sm text-ink-secondary">{subtitle}</p>}</div>{action}
      </div>}
      {children}
    </section>
  );
}
export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return <div className="group rounded-lg border border-line bg-surface p-5 shadow-none transition hover: hover:shadow-none">
    <p className="text-[11px] font-black uppercase tracking-widest text-ink-secondary">{label}</p>
    <p className="mt-1 text-4xl font-black tracking-tight text-ink">{value}</p>
    {hint && <p className="mt-1 text-xs text-ink-secondary">{hint}</p>}
  </div>;
}
export function Loading({ text = 'Loading…' }: { text?: string }) {
  return <div className="flex items-center gap-2 py-10 text-sm font-semibold text-ink-secondary"><Loader2 className="h-5 w-5 animate-spin" />{text}</div>;
}
export function Empty({ text }: { text: string }) {
  return <div className="rounded-xl border border-dashed border-line bg-canvas px-4 py-8 text-center text-sm text-ink-secondary">{text}</div>;
}
export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return <div className="flex gap-2 rounded-xl border border-absent bg-absent-bg px-4 py-3 text-sm font-semibold text-absent-text"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{error instanceof Error ? error.message : String(error)}</div>;
}
export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    verified: 'bg-present-bg text-present-text', present: 'bg-present-bg text-present-text',
    flagged: 'bg-late-bg text-late-text', late: 'bg-late-bg text-late-text',
    blocked: 'bg-absent-bg text-absent-text', manual: 'bg-brand-soft text-ink-secondary',
    absent: 'bg-absent-bg text-absent-text',
    pre_registered: 'bg-brand-soft text-brand', registered: 'bg-present-bg text-present-text',
    carryover: 'bg-late-bg text-late-text', borrowed: 'bg-brand-soft text-brand',
  };
  const Icon = ['verified','present','registered'].includes(status) ? CheckCircle2 : status === 'blocked' ? XCircle : status === 'flagged' ? ShieldAlert : Clock3;
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-black capitalize ${map[status] ?? 'bg-canvas text-ink-secondary'}`}><Icon className="h-3.5 w-3.5" />{status.replace(/_/g, ' ')}</span>;
}
/** User-facing label for an attendance kind (internal DB values stay stable). */
export function kindLabel(kind: unknown): string {
  const map: Record<string, string> = {
    session: 'Session check-in', clock_in: 'Check-in', clock_out: 'Check-out',
  };
  const k = String(kind ?? '');
  return map[k] ?? k.replace(/_/g, ' ');
}
export function Reasons({ reasons }: { reasons: unknown }) {
  const list = parseReasons(reasons);
  if (!list.length) return null;
  return <ul className="mt-1 space-y-0.5 text-xs text-ink-secondary">{list.map((r, i) => <li key={i}>• {r}</li>)}</ul>;
}
/** Poll a loader every `ms` (live boards replace realtime). */
export function usePolling(loader: () => Promise<void>, ms = 4000, deps: unknown[] = []) {
  useEffect(() => {
    let alive = true;
    const run = async () => { if (alive) await loader().catch(() => {}); };
    void run();
    const timer = setInterval(run, ms);
    return () => { alive = false; clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
export function useAsync<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const reload = async () => {
    setLoading(true);
    try { setData(await loader()); setError(null); }
    catch (e) { setError(e); }
    finally { setLoading(false); }
  };
  useEffect(() => { void reload(); /* eslint-disable-next-line */ }, deps);
  return { data, error, loading, reload, setData };
}
