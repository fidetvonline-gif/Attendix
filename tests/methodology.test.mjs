import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../src/pages/Methodology.tsx', import.meta.url), 'utf8');

test('methodology v2 covers the full scholarly structure', () => {
  for (const section of [
    'Abstract',
    'I. Introduction and Problem Formulation',
    'II. System Architecture',
    'III. Identity Verification Methodology (WebAuthn)',
    'IV. Geofencing Methodology (Haversine Distance)',
    'V. Session Control: Rotating Codes and the No-Device Path',
    'VI. Risk Scoring and Decision Methodology',
    'VII. Artificial Intelligence Analytics Methodology',
    'VIII. Institution and Programme Data Methodology (NBTE / NUC)',
    'IX. Data Model, Roles and Audit Methodology',
    'X. Security and Privacy Methodology',
    'XI. Testing and Validation',
    'XII. Case Study: Federal Polytechnic, Ukana',
    'XIII. Limitations and Future Work',
    'XIV. Conclusion',
    'References',
  ]) assert.ok(page.includes(section), `missing section: ${section}`);
});

test('methodology numbers match the built system', () => {
  for (const fact of [
    '300-metre', '30-second', '3,668', '208 polytechnics', '5,166',
    '355', '742 courses', '20 programmes', 'Ukana-only', '100253', 'PBKDF2',
    '100,000 iterations', 'Attendix_Scientific_Methodology.pdf',
  ]) assert.ok(page.includes(fact), `missing fact: ${fact}`);
});

test('methodology makes no invented claims', () => {
  for (const banned of [
    'Journal of Academic Integrity', '250 undergraduate', '1.48 seconds',
    '100% of unauthorized', 'military-grade', 'absolute non-repudiation',
    'Supabase', 'PostgreSQL', 'Row-Level Security',
  ]) assert.ok(!page.includes(banned), `invented/legacy claim present: ${banned}`);
});
