import { Fragment } from 'react';
import { LayoutGrid } from 'lucide-react';

/** FideTV "Our Apps" index — every product links back here. */
export const OUR_APPS_URL = 'https://fidetv.online/apps';

/**
 * The seven FideTV products, in the same order as fidetv.online/apps.
 * Attendix is the current app, so it is marked as such in the switcher.
 */
export const OUR_APPS = [
  { name: 'FideTV', href: 'https://fidetv.online', host: 'fidetv.online', current: false },
  { name: 'Attendix', href: 'https://attendixv2.fidetv.online', host: 'attendixv2.fidetv.online', current: true },
  { name: 'UKADA', href: 'https://ukada.fidetv.online', host: 'ukada.fidetv.online', current: false },
  { name: 'SpicyCircle', href: 'https://spicycircle.fidetv.online', host: 'spicycircle.fidetv.online', current: false },
  { name: 'WhatsApp Manager', href: 'https://whatsapp.fidetv.online', host: 'whatsapp.fidetv.online', current: false },
  { name: 'Style Hub', href: 'https://fashionstore.fidetv.online', host: 'fashionstore.fidetv.online', current: false },
  { name: 'Portfolio', href: 'https://fidelissibe.fidetv.online', host: 'fidelissibe.fidetv.online', current: false },
] as const;

/**
 * Small, discreet apps switcher for footers: an "Our Apps" link to the
 * index page followed by plain text links to each product. No cards,
 * no badges — just one quiet row that wraps on small screens.
 */
export function OurAppsSwitcher({ className = '' }: { className?: string }) {
  return (
    <nav aria-label="Our Apps" className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-secondary ${className}`}>
      <a href={OUR_APPS_URL} className="font-bold text-ink hover:text-brand-hover">Our Apps</a>
      <span aria-hidden="true" className="text-line">|</span>
      <ul className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {OUR_APPS.map((app, index) => (
          <Fragment key={app.href}>
            {index > 0 && <li aria-hidden="true" className="text-line">·</li>}
            <li>
              <a
                href={app.href}
                title={`${app.name} — ${app.host}`}
                aria-current={app.current ? 'page' : undefined}
                className={app.current ? 'font-bold text-brand' : 'hover:text-brand-hover'}
              >
                {app.name}
              </a>
            </li>
          </Fragment>
        ))}
      </ul>
    </nav>
  );
}

/** Discreet "Our Apps" link for the staff / Super Admin sidebar footer. */
export function OurAppsSidebarLink({ compact = false }: { compact?: boolean }) {
  return (
    <a
      href={OUR_APPS_URL}
      title="Our Apps — fidetv.online/apps"
      className={`mt-2 flex min-h-11 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-semibold text-ink-secondary hover:bg-canvas hover:text-ink lg:min-h-[30px] ${compact ? '' : 'border border-line'}`}
    >
      <LayoutGrid className="h-4 w-4 shrink-0" />
      {!compact && 'Our Apps'}
      {compact && <span className="sr-only">Our Apps</span>}
    </a>
  );
}
