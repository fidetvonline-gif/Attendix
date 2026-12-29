import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const srcFiles = [];
for (const dir of ['src', 'src/pages', 'src/components', 'src/lib']) {
  for (const f of readdirSync(new URL(`../${dir}`, import.meta.url))) {
    if (/\.(tsx|ts)$/.test(f)) srcFiles.push(`${dir}/${f}`);
  }
}
// Internal identifiers kept stable for DB/API compatibility (not user-facing).
const INTERNAL = /clock_in|clock_out|Clock3|CalendarClock|manual-clock(-scan)?|attendance\.clock|\/clock-in|'\/clock'/g;

test('no user-facing clock-in wording remains in src', () => {
  for (const f of srcFiles) {
    const visible = read(f).replace(INTERNAL, '');
    assert.ok(!/clock/i.test(visible), `${f} still contains clock wording`);
  }
  for (const f of ['README.md', 'DOCUMENTATION.md']) {
    const visible = read(f).replace(/manual-clock(-scan)?|clock_in|clock_out|\/clock-in/g, '');
    assert.ok(!/clock[- ]?(in|out)/i.test(visible), `${f} still contains clock-in/out wording`);
  }
});

test('public menu order and single unified Check-in item', () => {
  const app = read('src/App.tsx');
  const labels = [...app.matchAll(/\{ to: '[^']+', label: '([^']+)' \}/g)].map((m) => m[1]);
  assert.deepEqual(labels, ['Register', 'Check-in', 'Digital ID', 'Methodology', 'Help']);
  assert.ok(app.includes('Staff sign in') && app.includes('Set up your organisation'));
  assert.ok(app.includes('<Route path="/clock-in" element={<Navigate to="/check-in?type=staff" replace />} />'),
    'old /clock-in route redirects to staff check-in tab');
  const pub = read('src/pages/Public.tsx');
  assert.ok(pub.includes('Student check-in') && pub.includes('Staff check in / out'), 'unified tabs present');
  assert.ok(pub.includes("params.get('type') === 'staff'"), 'tab selected by query');
});
