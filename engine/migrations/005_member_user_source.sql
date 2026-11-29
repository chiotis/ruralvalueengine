-- Where an extra member login came from: added by hand in the admin panel, or imported
-- from the epaithros+ member list (with the epaithros+ username, for later checks).
ALTER TABLE member_users
  ADD COLUMN source text NOT NULL DEFAULT 'admin' CHECK (source IN ('admin', 'epaithros')),
  ADD COLUMN epaithros_user text;
