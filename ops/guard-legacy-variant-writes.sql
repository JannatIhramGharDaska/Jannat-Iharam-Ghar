-- Apply on the verified production database before the commerce migration.
-- Keep the guard installed while any legacy deployment can write to this database.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';

CREATE FUNCTION public.block_legacy_variant_removal()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Variant removal is disabled during the commerce rollout. Archive the variant instead.'
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER block_variant_delete_during_rollout
BEFORE DELETE ON public."Variant"
FOR EACH ROW EXECUTE FUNCTION public.block_legacy_variant_removal();

CREATE TRIGGER block_variant_truncate_during_rollout
BEFORE TRUNCATE ON public."Variant"
FOR EACH STATEMENT EXECUTE FUNCTION public.block_legacy_variant_removal();

COMMIT;
