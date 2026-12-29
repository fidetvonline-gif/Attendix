-- Phase 3: NBTE / NUC registration flow.
-- Member records keep the institution the student found in the NBTE register
-- (polytechnics/technical) or NUC list (universities), plus the approved
-- department/programme they picked. Existing imported members keep NULLs.
ALTER TABLE members ADD COLUMN institution_name TEXT;
ALTER TABLE members ADD COLUMN institution_type TEXT;      -- Polytechnic | University | ...
ALTER TABLE members ADD COLUMN institution_regulator TEXT; -- NBTE | NUC
ALTER TABLE members ADD COLUMN nbte_institution_id TEXT;

-- Curriculum-created courses carry their code, credit units and source so
-- lecturer sessions/attendance work on real course records and the source
-- (e.g. "NBTE curriculum") is labelled in the UI.
ALTER TABLE courses ADD COLUMN course_code TEXT;
ALTER TABLE courses ADD COLUMN credit_units INTEGER;
ALTER TABLE courses ADD COLUMN source TEXT;                -- e.g. 'NBTE curriculum'
CREATE INDEX idx_courses_org_code ON courses(organisation_id, course_code);
