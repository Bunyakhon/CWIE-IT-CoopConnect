-- F02: allow real Staff/Admin to cancel an approved request before work starts.
-- User-owned activation on PostgreSQL 16 / public / cwie_system.
-- The Service must check the current request's status AND started_at under lock.
-- No previously applied migration is changed or rerun.
\set ON_ERROR_STOP on
SELECT set_config('cwie.confirm', :'confirm', false);
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL search_path=public,pg_catalog;
DO $target$
BEGIN
  IF current_database()<>'cwie_system' OR current_setting('cwie.confirm')<>'cwie_system'
    OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
    OR current_schema()<>'public' OR pg_is_in_recovery() OR inet_server_addr() IS NOT NULL
  THEN RAISE EXCEPTION 'F02 cancellation target refused'; END IF;
END $target$;

-- Stable preservation checks; application transactions take Request before Review.
LOCK TABLE public.coop_requests IN SHARE MODE;
LOCK TABLE public.coop_request_reviews IN ACCESS EXCLUSIVE MODE;
DO $migration$
DECLARE
  previous_expression text;
  previous_validated boolean;
  other_constraints_before text;
  requests_before text;
  reviews_before text;
BEGIN
  SELECT pg_get_expr(c.conbin,c.conrelid), c.convalidated
    INTO previous_expression, previous_validated
    FROM pg_constraint c
    WHERE c.conrelid='public.coop_request_reviews'::regclass
      AND c.conname='coop_reviews_transition_check' AND c.contype='c'
      AND c.conislocal AND c.coninhcount=0 AND NOT c.connoinherit;
  IF previous_expression IS NULL
    OR position('document_issued' IN previous_expression)>0
  THEN RAISE EXCEPTION 'F02 transition CHECK missing, already applied, or unexpected drift'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.coop_request_reviews'::regclass
      AND conname='coop_reviews_actor_check' AND contype='c')
    OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.coop_request_reviews'::regclass
      AND conname='coop_reviews_reason_check' AND contype='c')
    OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.coop_request_reviews'::regclass
      AND attname='super_admin_id' AND atttypid='uuid'::regtype AND NOT attisdropped)
    OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.coop_requests'::regclass
      AND attname='started_at' AND atttypid='timestamptz'::regtype AND NOT attisdropped)
    OR EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('public.coop_requests'::regclass,'public.coop_request_reviews'::regclass)
      AND (relrowsecurity OR relforcerowsecurity))
  THEN RAISE EXCEPTION 'F02 existing actor/request schema needs review'; END IF;

  SELECT md5(coalesce(string_agg(md5(to_jsonb(r)::text),'' ORDER BY id),''))
    INTO requests_before FROM public.coop_requests r;
  SELECT md5(coalesce(string_agg(md5(to_jsonb(r)::text),'' ORDER BY id),''))
    INTO reviews_before FROM public.coop_request_reviews r;
  SELECT md5(coalesce(string_agg(to_jsonb(c)::text,'' ORDER BY c.oid),''))
    INTO other_constraints_before FROM pg_constraint c
    WHERE c.conrelid IN ('public.coop_requests'::regclass,'public.coop_request_reviews'::regclass)
      AND NOT (c.conrelid='public.coop_request_reviews'::regclass AND c.conname='coop_reviews_transition_check');

  -- Preserve the entire installed predicate verbatim, including every historical
  -- Student/Teacher/Head/Staff/Admin transition. Only this explicit OR is added.
  EXECUTE 'ALTER TABLE public.coop_request_reviews DROP CONSTRAINT coop_reviews_transition_check';
  EXECUTE format(
    $check$ALTER TABLE public.coop_request_reviews ADD CONSTRAINT coop_reviews_transition_check CHECK ((%s) OR (actor_role IN ('department_staff','super_admin') AND decision='cancel' AND from_status IN ('approved','document_issued') AND to_status='cancelled')) NOT VALID$check$,
    previous_expression);
  -- Preserve the previous validation state; do not force validation of legacy
  -- history that was deliberately retained under a NOT VALID constraint.
  IF previous_validated THEN
    EXECUTE 'ALTER TABLE public.coop_request_reviews VALIDATE CONSTRAINT coop_reviews_transition_check';
  END IF;

  IF requests_before IS DISTINCT FROM
      (SELECT md5(coalesce(string_agg(md5(to_jsonb(r)::text),'' ORDER BY id),'')) FROM public.coop_requests r)
    OR reviews_before IS DISTINCT FROM
      (SELECT md5(coalesce(string_agg(md5(to_jsonb(r)::text),'' ORDER BY id),'')) FROM public.coop_request_reviews r)
    OR other_constraints_before IS DISTINCT FROM
      (SELECT md5(coalesce(string_agg(to_jsonb(c)::text,'' ORDER BY c.oid),'')) FROM pg_constraint c
       WHERE c.conrelid IN ('public.coop_requests'::regclass,'public.coop_request_reviews'::regclass)
         AND NOT (c.conrelid='public.coop_request_reviews'::regclass AND c.conname='coop_reviews_transition_check'))
    OR NOT EXISTS (SELECT 1 FROM pg_constraint c
      WHERE c.conrelid='public.coop_request_reviews'::regclass AND c.conname='coop_reviews_transition_check'
        AND c.contype='c' AND c.convalidated=previous_validated
        AND position('document_issued' IN pg_get_expr(c.conbin,c.conrelid))>0)
  THEN RAISE EXCEPTION 'F02 cancellation preservation/postflight check failed'; END IF;
END $migration$;
COMMIT;
-- No data DML, added tables/columns/triggers, history edits, or request deletion.

