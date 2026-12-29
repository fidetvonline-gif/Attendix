import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const tsxFiles = [];
for (const dir of ['src', 'src/pages', 'src/components', 'src/components/ui']) {
  for (const f of readdirSync(new URL(`../${dir}`, import.meta.url))) {
    if (f.endsWith('.tsx')) tsxFiles.push(`${dir}/${f}`);
  }
}

test('blue theme tokens defined exactly in :root', () => {
  const css = read('src/index.css');
  for (const token of [
    '--bg-canvas: #F3F4F6', '--bg-surface: #FFFFFF', '--text-primary: #111827',
    '--text-secondary: #4B5563', '--border-subtle: #D1D5DB', '--brand-primary: #1D4ED8',
    '--brand-hover: #1E40AF', '--brand-soft: #EFF6FF', '--brand-text: #FFFFFF',
    '--status-present: #059669', '--status-present-bg: #D1FAE5', '--status-present-text: #065F46',
    '--status-late: #D97706', '--status-late-bg: #FEF3C7', '--status-late-text: #92400E',
    '--status-absent: #DC2626', '--status-absent-bg: #FEE2E2', '--status-absent-text: #991B1B',
  ]) assert.ok(css.includes(token), `missing token ${token}`);
});

test('components use tokens, not raw palette colours or hardcoded hex', () => {
  const palette = /(bg|text|border|ring|from|to|via|shadow)-(indigo|purple|violet|emerald|slate|gray|neutral|blue|green|red|amber|yellow|orange|pink|rose|teal|cyan|sky|lime|fuchsia|stone|zinc)-\d+/;
  for (const f of tsxFiles) {
    const src = read(f);
    assert.ok(!palette.test(src), `${f} uses a raw Tailwind palette colour`);
    assert.ok(!/#[0-9a-fA-F]{6}\b/.test(src), `${f} hardcodes a hex colour`);
  }
});

test('banned generic defaults stay out: no gradient/glow/pill-badge hero', () => {
  const all = tsxFiles.map(read).join('\n');
  assert.ok(!/gradient|blur-\[120px\]|animate-pulse rounded-full/.test(all), 'gradient/glow found');
  const home = read('src/pages/Public.tsx');
  assert.ok(!home.includes('BIOMETRIC'), 'old generic hero headline still present');
  assert.ok(home.includes('Attendance verified by person, place and time.'), 'restrained hero missing');
});
