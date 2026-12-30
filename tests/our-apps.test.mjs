import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const APPS = [
  ['FideTV', 'https://fidetv.online'],
  ['Attendix', 'https://attendixv2.fidetv.online'],
  ['UKADA', 'https://ukada.fidetv.online'],
  ['SpicyCircle', 'https://spicycircle.fidetv.online'],
  ['WhatsApp Manager', 'https://whatsapp.fidetv.online'],
  ['Style Hub', 'https://fashionstore.fidetv.online'],
  ['Portfolio', 'https://fidelissibe.fidetv.online'],
];

test('Our Apps switcher lists all seven products and links to the index', () => {
  const src = read('src/components/our-apps.tsx');
  assert.ok(src.includes("export const OUR_APPS_URL = 'https://fidetv.online/apps'"));
  for (const [name, href] of APPS) {
    assert.ok(src.includes(`name: '${name}', href: '${href}'`), `${name} -> ${href}`);
  }
  // Exactly seven entries, Attendix marked current, plain links (no dead buttons).
  assert.equal([...src.matchAll(/\{ name: '/g)].length, 7);
  assert.ok(src.includes("name: 'Attendix'") && src.includes('current: true'));
  assert.ok(src.includes("aria-current={app.current ? 'page' : undefined}"));
  assert.ok(src.includes('href={OUR_APPS_URL}') && src.includes('href={app.href}'));
  assert.ok(!src.includes('<button'), 'switcher uses real links, not buttons');
  // Blue theme tokens only, no gradients or decorative styling.
  assert.ok(!/gradient|bg-\[|text-\[#/.test(src), 'no gradients or raw colours');
  assert.ok(src.includes('text-brand') && src.includes('text-ink-secondary'));
});

test('Our Apps appears in public menu, footers and sidebar footers', () => {
  const app = read('src/App.tsx');
  // Public menu (desktop from lg, plus mobile menu) and both footers.
  assert.ok(app.includes('<a href={OUR_APPS_URL} className="hidden hover:text-brand-hover lg:inline">Our Apps</a>'));
  assert.ok(app.includes('Our Apps <ExternalLink'), 'mobile public menu link');
  assert.equal([...app.matchAll(/<OurAppsSwitcher/g)].length, 2, 'public + staff footers');
  assert.ok(app.includes('<OurAppsSidebarLink compact={compact} />'), 'staff sidebar footer');
  // Existing public menu order and check-in wording are unchanged.
  const labels = [...app.matchAll(/\{ to: '[^']+', label: '([^']+)' \}/g)].map((m) => m[1]);
  assert.deepEqual(labels, ['Register', 'Check-in', 'Digital ID', 'Methodology', 'Help']);

  const sup = read('src/pages/Super.tsx');
  assert.ok(sup.includes('<OurAppsSwitcher'), 'Super Admin footer');
  assert.ok(sup.includes('<OurAppsSidebarLink compact={compact} />'), 'Super Admin sidebar footer');
});
