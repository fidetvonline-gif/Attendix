// Institution / programme / curriculum data for student registration.
// Static datasets harvested from the regulators:
//  - NBTE public register (schools only in the UI: polytechnics, colleges
//    of nursing/health technology and allied institutions — skills training
//    centres, master craft persons and vocational enterprise institutions
//    are filtered out at load by the shared filter in worker/lib/nbte.js)
//  - NUC (universities)
// See scripts/harvest-nbte.mjs and public/data/*/meta or source fields.
// @ts-ignore - shared pure helpers also used by the Workers API and tests
import { groupProgrammesByDepartment, levelsForProgramme, searchInstitutions, sessionOptions, curriculumCourses, findInstitutionByProfileCode, profileCodeOf, isSchoolInstitution, filterSchoolInstitutions, classifyProfileCode, nonSchoolProfileMessage, SCHOOLS_ONLY_MESSAGE } from '../../worker/lib/nbte.js';

export { groupProgrammesByDepartment, levelsForProgramme, searchInstitutions, sessionOptions, curriculumCourses, findInstitutionByProfileCode, profileCodeOf, isSchoolInstitution, filterSchoolInstitutions, classifyProfileCode, nonSchoolProfileMessage, SCHOOLS_ONLY_MESSAGE };

export interface InstitutionOption {
  id: string;
  n: string; // name
  t: string; // type: Polytechnic | University | ...
  o: string; // ownership
  s: string; // state
  c: number; // approved programme count (NBTE)
  regulator: 'NBTE' | 'NUC';
}

export interface ProgrammeOption {
  name: string;
  accreditation?: string;
  validUntil?: string;
  status?: string;
  award?: string | null;
  discipline?: string;
}

const cache = new Map<string, Promise<any>>();
function loadJson(path: string): Promise<any> {
  if (!cache.has(path)) {
    cache.set(path, fetch(path).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  }
  return cache.get(path)!;
}

export async function loadInstitutionIndex(): Promise<{
  institutions: InstitutionOption[];
  profileCodeIndex: InstitutionOption[];
  nbteMeta: any;
  nucMeta: any;
}> {
  const [nbte, universities, nbteMeta] = await Promise.all([
    loadJson('/data/nbte/institutions.json'),
    loadJson('/data/nuc/universities.json'),
    loadJson('/data/nbte/meta.json'),
  ]);
  // Full raw index is kept ONLY so a non-school profile code entered at
  // setup/link can be explained ("skills training centre — schools only").
  // Every search/picker uses `institutions`, which is schools-only.
  const profileCodeIndex: InstitutionOption[] = [];
  for (const row of nbte ?? []) {
    profileCodeIndex.push({ id: String(row.i), n: row.n, t: row.t, o: row.o, s: row.s, c: row.c ?? 0, regulator: 'NBTE' });
  }
  for (const uni of universities?.universities ?? []) {
    profileCodeIndex.push({
      id: uni.id, n: uni.name, t: 'University', o: uni.ownership ?? '', s: uni.state ?? '', c: 0, regulator: 'NUC',
    });
  }
  const institutions = filterSchoolInstitutions(profileCodeIndex) as InstitutionOption[];
  return { institutions, profileCodeIndex, nbteMeta, nucMeta: universities };
}

/** Approved programmes for a chosen institution, grouped by department. */
export async function loadDepartments(inst: InstitutionOption): Promise<{
  departments: { department: string; programmes: ProgrammeOption[] }[];
  sourceNote: string;
}> {
  if (inst.regulator === 'NBTE') {
    const data = await loadJson(`/data/nbte/programmes/${inst.id}.json`);
    if (data?.programmes?.length) {
      return {
        departments: groupProgrammesByDepartment(data.programmes),
        sourceNote: 'Approved programmes from the NBTE register for this institution.',
      };
    }
    return {
      departments: [],
      sourceNote: 'Programme list for this institution is not loaded yet — enter your department and programme manually below.',
    };
  }
  const nuc = await loadJson('/data/nuc/programmes.json');
  if (nuc?.mode === 'per-university' && nuc.universities?.[inst.id]?.length) {
    const details = nuc.details?.[inst.id] as any[] | undefined;
    const programmes = details?.length
      ? details.map((d) => ({
          name: d.name, status: 'Active',
          accreditation: d.accreditationStatus && d.accreditationStatus !== 'Not Available'
            ? `${d.accreditationStatus} accreditation${d.accreditationYear ? ` (${d.accreditationYear})` : ''}` : undefined,
        }))
      : nuc.universities[inst.id].map((name: string) => ({ name, status: 'Active' }));
    return {
      departments: groupProgrammesByDepartment(programmes),
      sourceNote: 'Programmes for this university from the NUC Nigerian University System directory.',
    };
  }
  const faculties = nuc?.faculties ?? [];
  return {
    departments: faculties.map((f: any) => ({
      department: f.faculty,
      programmes: (f.programmes ?? []).map((name: string) => ({ name, status: 'Active' })),
    })),
    sourceNote: 'Standard NUC disciplines — programme availability varies by university; confirm yours with the institution.',
  };
}

export async function loadCurriculum(): Promise<any> {
  return loadJson('/data/nbte/curriculum.json');
}
