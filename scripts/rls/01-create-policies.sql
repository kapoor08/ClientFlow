-- Retired partial policy template. Use the reviewed, versioned Drizzle migration
-- 0058 via npm run db:migrate. Never install this old subset alongside it.
DO $$ BEGIN
  RAISE EXCEPTION 'CF053_RETIRED_POLICY_TEMPLATE: see scripts/rls/README.md';
END $$;
