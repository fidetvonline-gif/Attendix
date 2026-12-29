-- Institution profile code: one Attendix organisation per institution.
-- NBTE institutions use their NBTE register profile code (e.g. 100253 for
-- Federal Polytechnic, Ukana). NUC universities use the stable university id
-- from the NUC list in our dataset (the NUC source carries no numeric
-- profile code), labelled as such in the UI.
ALTER TABLE organisations ADD COLUMN profile_code TEXT;
ALTER TABLE organisations ADD COLUMN profile_regulator TEXT; -- NBTE | NUC
ALTER TABLE organisations ADD COLUMN institution_type TEXT;
ALTER TABLE organisations ADD COLUMN institution_state TEXT;
ALTER TABLE organisations ADD COLUMN institution_ownership TEXT;
CREATE UNIQUE INDEX idx_organisations_profile
  ON organisations(profile_regulator, profile_code)
  WHERE profile_code IS NOT NULL;
