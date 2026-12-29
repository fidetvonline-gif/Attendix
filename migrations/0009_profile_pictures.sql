-- Profile pictures + organisation logo (free storage: no R2/paid service).
-- The browser resizes/compresses to at most 256x256 and ~60 KB, then the
-- image is stored as a small data URL in D1. Server validates type, magic
-- bytes and size (worker/lib/profile-image.js). NULL = initials fallback.
ALTER TABLE users ADD COLUMN avatar TEXT;
ALTER TABLE super_admins ADD COLUMN avatar TEXT;
ALTER TABLE members ADD COLUMN photo TEXT;
ALTER TABLE organisations ADD COLUMN logo TEXT;
