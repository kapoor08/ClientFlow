-- Retired partial enable template. An acknowledgement cannot prove readiness.
-- Activation needs a new environment-specific reviewed deployment plan covering
-- all 49 protected tables, grants, roles, existing policies and rollback.
BEGIN;
DO $$ BEGIN
  RAISE EXCEPTION 'CF053_RLS_ROLLOUT_NOT_REVIEWED: partial enable template retired; see scripts/rls/README.md';
END $$;
COMMIT;
