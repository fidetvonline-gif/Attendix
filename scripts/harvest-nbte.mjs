#!/usr/bin/env node
// Harvest the NBTE public register (https://www.digitalnbte.nbte.gov.ng)
// into static JSON under public/data/nbte/ for the registration flow.
//
//   node scripts/harvest-nbte.mjs [--programmes=polytechnic|all|none]
//                                 [--delay=300] [--limit=N]
//
// Polite by design: sequential requests with a delay, HTML cached in
// .nbte-cache/ (resumable — re-runs only fetch what is missing), and it
// stops immediately on HTTP 429/403. Source: National Board for Technical
// Education public register; data is factual registry information and the
// UI attributes NBTE with the harvest date.
//
// Schools only: Attendix search/pickers include only Polytechnic, College
// of Nursing, College of Health Technology and Allied Institution (plus
// NUC universities). Skills Training Centre, Master Craft Person and
// Vocational Enterprise Institution rows stay in the raw index ONLY so a
// non-school profile code can be explained at setup; the shared filter in
// worker/lib/nbte.js (isSchoolInstitution) excludes them at load/search,
// so re-running this harvest keeps the UI schools-only.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = join(root, '.nbte-cache');
const outDir = join(root, 'public/data/nbte');
const progDir = join(outDir, 'programmes');
mkdirSync(cacheDir, { recursive: true });
mkdirSync(progDir, { recursive: true });

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('='); return [k, v ?? 'true'];
}));
const delayMs = Number(args.delay ?? 300);
const progScope = args.programmes ?? 'polytechnic';
const limit = args.limit ? Number(args.limit) : Infinity;
const BASE = 'https://www.digitalnbte.nbte.gov.ng';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchCached(url, cacheName) {
  const cachePath = join(cacheDir, cacheName);
  if (existsSync(cachePath)) return readFileSync(cachePath, 'utf8');
  await sleep(delayMs);
  const res = await fetch(url, { headers: { 'user-agent': 'Attendix NBTE register harvest (educational attendance system; contact via fidetv.online)' } });
  if (res.status === 429 || res.status === 403) {
    throw new Error(`STOP: NBTE returned HTTP ${res.status} for ${url}. Harvest halted; cached pages are kept for resume.`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const text = await res.text();
  writeFileSync(cachePath, text);
  return text;
}

const unescapeHtml = (s) => s
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&middot;/g, '·')
  .replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const stripTags = (s) => unescapeHtml(s.replace(/<[^>]+>/g, ' '));

// ---- institution listing pages ----
function parseListing(html) {
  const rows = [];
  const re = /<a class="irow" href="[^"]*\/Public\/Institutions\/(\d+)">[\s\S]*?<span class="irow__name">([\s\S]*?)<\/span>\s*<span class="irow__meta">([\s\S]*?)<\/span>[\s\S]*?<span class="irow__count"><b class="num">([\d,]+)<\/b>\s*([^<]*)<\/span>/g;
  for (const m of html.matchAll(re)) {
    const meta = stripTags(m[3]).split('·').map((x) => x.trim());
    rows.push({
      id: m[1],
      name: stripTags(m[2]),
      type: meta[0] ?? '',
      ownership: meta[1] ?? '',
      state: (meta[2] ?? '').replace(/\s*State$/, ''),
      programmeCount: Number(m[4].replace(/,/g, '')),
      countLabel: m[5].trim(),
    });
  }
  return rows;
}

async function harvestInstitutions() {
  const first = await fetchCached(`${BASE}/Public/Institutions`, 'institutions-page-1.html');
  const totalMatch = first.match(/<strong>([\d,]+)<\/strong> institutions/);
  const total = totalMatch ? Number(totalMatch[1].replace(/,/g, '')) : null;
  const pageNums = [...first.matchAll(/Institutions\?page=(\d+)/g)].map((m) => Number(m[1]));
  const lastPage = Math.max(...pageNums, 1);
  console.log(`NBTE register: ${total} institutions, ${lastPage} listing pages`);
  const byId = new Map();
  for (const r of parseListing(first)) byId.set(r.id, r);
  for (let page = 2; page <= lastPage; page++) {
    const html = await fetchCached(`${BASE}/Public/Institutions?page=${page}`, `institutions-page-${page}.html`);
    for (const r of parseListing(html)) byId.set(r.id, r);
    if (page % 50 === 0) console.log(`  listing page ${page}/${lastPage}, ${byId.size} institutions so far`);
  }
  return { institutions: [...byId.values()].sort((a, b) => a.name.localeCompare(b.name)), total };
}

// ---- per-institution accredited programmes ----
function parseProgrammes(html) {
  const programmes = [];
  for (const rowMatch of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const row = rowMatch[1];
    const cells = [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => stripTags(c[1]));
    if (cells.length < 5 || cells[0] === 'Programme') continue;
    const progId = row.match(/\/Public\/Programmes\/([A-Za-z0-9]+)/)?.[1] ?? null;
    const valid = cells[2].match(/^(\d{1,2} \w{3} \d{4})/)?.[1] ?? cells[2];
    programmes.push({
      name: cells[0],
      accreditation: cells[1],
      validUntil: valid,
      status: cells[4],
      nbteProgrammeId: progId,
    });
  }
  return programmes;
}

async function harvestProgrammes(institutions) {
  const targets = institutions
    .filter((i) => progScope === 'all' || i.type === 'Polytechnic')
    .slice(0, limit);
  console.log(`Harvesting programmes for ${targets.length} institutions (scope=${progScope})`);
  let done = 0; let withProgrammes = 0; let totalProgrammes = 0;
  for (const inst of targets) {
    const html = await fetchCached(`${BASE}/Public/Institutions/${inst.id}`, `institution-${inst.id}.html`);
    const programmes = parseProgrammes(html);
    if (programmes.length) withProgrammes++;
    totalProgrammes += programmes.length;
    writeFileSync(join(progDir, `${inst.id}.json`), JSON.stringify({
      institutionId: inst.id, institutionName: inst.name, programmes,
    }));
    done++;
    if (done % 50 === 0) console.log(`  programmes ${done}/${targets.length}`);
  }
  return { institutionsWithProgrammes: withProgrammes, totalProgrammes, harvested: done };
}

const { institutions, total } = await harvestInstitutions();
// Compact index for browser search: short keys keep the file lean.
writeFileSync(join(outDir, 'institutions.json'), JSON.stringify(institutions.map((i) => ({
  i: i.id, n: i.name, t: i.type, o: i.ownership, s: i.state, c: i.programmeCount,
}))));
console.log(`Wrote ${institutions.length} institutions to public/data/nbte/institutions.json`);

let progStats = { institutionsWithProgrammes: 0, totalProgrammes: 0, harvested: 0 };
if (progScope !== 'none') progStats = await harvestProgrammes(institutions);

const SCHOOL_TYPES = ['Polytechnic', 'College of Nursing', 'College of Health Technology', 'Allied Institution'];
const NON_SCHOOL_TYPES = ['Skills Training Centre', 'Master Craft Person', 'Vocational Enterprise Institution'];
const schoolCounts = Object.fromEntries(SCHOOL_TYPES.map((t) => [t, institutions.filter((i) => i.type === t).length]));
const nbteSchools = Object.values(schoolCounts).reduce((a, b) => a + b, 0);
const meta = {
  source: 'National Board for Technical Education (NBTE) public register',
  sourceUrl: `${BASE}/Public/Institutions`,
  harvestedAt: new Date().toISOString().slice(0, 10),
  schoolsOnly: true,
  schoolTypesIncluded: SCHOOL_TYPES,
  nonSchoolTypesExcluded: NON_SCHOOL_TYPES,
  nbteSchools,
  nbteSchoolCountsByType: schoolCounts,
  nonSchoolsExcludedFromUi: institutions.length - nbteSchools,
  programmeScope: progScope,
  institutionsWithProgrammesHarvested: progStats.harvested,
  totalProgrammesHarvested: progStats.totalProgrammes,
  note: 'Schools only in Attendix search/pickers (shared filter in worker/lib/nbte.js, applied at load). Skills training centres, master craft persons and vocational enterprise institutions are excluded everywhere in the UI; raw rows are kept in institutions.json only so a non-school profile code can be explained at setup. Programmes harvested for polytechnics first; re-run scripts/harvest-nbte.mjs --programmes=all to extend coverage. Cached pages in .nbte-cache make re-runs resumable.',
};
writeFileSync(join(outDir, 'meta.json'), JSON.stringify(meta, null, 2));
console.log(JSON.stringify(meta, null, 2));
