import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Clock3, Loader2, ShieldAlert, XCircle } from 'lucide-react';
import { parseReasons } from '@/lib/device';

export const inputCls = 'w-full rounded-xl border border-neutral-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/20';
export const labelCls = 'block text-xs font-bold uppercase tracking-wide text-neutral-500 mb-1.5';
export const btnPrimary = 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-900 disabled:opacity-50 disabled:cursor-not-allowed';
export const btnSecondary = 'inline-flex items-center justify-center gap-2 rounded-xl border border-neutral-300 bg-white px-4 py-2.5 text-sm font-bold text-neutral-800 hover:bg-neutral-50 disabled:opacity-50';
export const btnDanger = 'inline-flex items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-bold text-red-700 hover:bg-red-100 disabled:opacity-50';

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className={labelCls}>{label}</span>{children}</label>;
}
export function Card({ title, subtitle, children, action }: { title?: string; subtitle?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
      {(title || action) && <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>{title && <h2 className="text-lg font-black text-neutral-900">{title}</h2>}{subtitle && <p className="mt-0.5 text-sm text-neutral-500">{subtitle}</p>}</div>{action}
      </div>}
      {children}
    </section>
  );
}
export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
    <p className="text-[11px] font-black uppercase tracking-widest text-neutral-400">{label}</p>
    <p className="mt-1 text-3xl font-black text-neutral-900">{value}</p>
    {hint && <p className="mt-1 text-xs text-neutral-500">{hint}</p>}
  </div>;
}
export function Loading({ text = 'Loading…' }: { text?: string }) {
  return <div className="flex items-center gap-2 py-10 text-sm font-semibold text-neutral-500"><Loader2 className="h-5 w-5 animate-spin" />{text}</div>;
}
export function Empty({ text }: { text: string }) {
  return <div className="rounded-xl border border-dashed border-neutral-300 bg-neutral-50 px-4 py-8 text-center text-sm text-neutral-500">{text}</div>;
}
export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return <div className="flex gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{error instanceof Error ? error.message : String(error)}</div>;
}
export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    verified: 'bg-emerald-100 text-emerald-800', present: 'bg-emerald-100 text-emerald-800',
    flagged: 'bg-amber-100 text-amber-900', late: 'bg-amber-100 text-amber-900',
    blocked: 'bg-red-100 text-red-800', manual: 'bg-neutral-200 text-neutral-700',
    absent: 'bg-neutral-100 text-neutral-500',
  };
  const Icon = status === 'verified' || status === 'present' ? CheckCircle2 : status === 'blocked' ? XCircle : status === 'flagged' ? ShieldAlert : Clock3;
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-black capitalize ${map[status] ?? 'bg-neutral-100 text-neutral-600'}`}><Icon className="h-3.5 w-3.5" />{status.replace('_', ' ')}</span>;
}
export function Reasons({ reasons }: { reasons: unknown }) {
  const list = parseReasons(reasons);
  if (!list.length) return null;
  return <ul className="mt-1 space-y-0.5 text-xs text-neutral-500">{list.map((r, i) => <li key={i}>• {r}</li>)}</ul>;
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
