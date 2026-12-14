-- F06 only: user-owned, one-time forward activation for PostgreSQL 16/cwie_system.
-- No activity, target, group, publication or history row is changed by this migration.
\set ON_ERROR_STOP on
SELECT set_config('cwie.confirm', :'confirm', false);
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
DO $target$
BEGIN
  IF current_database()<>'cwie_system' OR current_setting('cwie.confirm')<>'cwie_system'
    OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
    OR current_schema()<>'public' OR pg_is_in_recovery() OR inet_server_addr() IS NOT NULL
  THEN RAISE EXCEPTION 'F06 activation target refused'; END IF;
END $target$;
SELECT pg_advisory_xact_lock(624061106);
LOCK TABLE public.coop_activities, public.coop_activity_history, public.coop_activity_targets,
  public.coop_activity_groups, public.coop_activity_group_history IN ACCESS EXCLUSIVE MODE;
DO $preflight$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
    WHERE p.oid='public.coop_activity_guard()'::regprocedure AND p.prorettype='trigger'::regtype
      AND l.lanname='plpgsql' AND NOT p.prosecdef AND p.proconfig IS NULL
      AND regexp_replace(p.prosrc,'[[:space:]]','','g')=regexp_replace($old$
      BEGIN
        IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Activity history is protected'; END IF;
        IF OLD.status='canceled' OR NEW.version<>OLD.version+1 OR
          (NEW.id,NEW.created_by,NEW.creation_key,NEW.creation_hash,NEW.created_at) IS DISTINCT FROM
          (OLD.id,OLD.created_by,OLD.creation_key,OLD.creation_hash,OLD.created_at) OR
          (OLD.published_at IS NOT NULL AND NEW.published_at IS DISTINCT FROM OLD.published_at)
          THEN RAISE EXCEPTION 'Invalid activity transition'; END IF;
        RETURN NEW;
      END $old$,'[[:space:]]','','g'))
  THEN RAISE EXCEPTION 'Unknown or already transitioned F06 activity guard; review schema'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint k
    WHERE k.conrelid='public.coop_activity_history'::regclass AND k.confrelid='public.coop_activities'::regclass
      AND k.conname='coop_activity_history_activity_id_fkey' AND k.contype='f' AND k.convalidated
      AND NOT k.condeferrable AND k.confdeltype='r' AND k.confupdtype='a'
      AND ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY x(num,ord)
        JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=x.num ORDER BY ord)=ARRAY['activity_id']::text[]
      AND ARRAY(SELECT a.attname::text FROM unnest(k.confkey) WITH ORDINALITY x(num,ord)
        JOIN pg_attribute a ON a.attrelid=k.confrelid AND a.attnum=x.num ORDER BY ord)=ARRAY['id']::text[])
  THEN RAISE EXCEPTION 'Unexpected F06 history FK'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.coop_activity_history'::regclass
    AND conname='coop_activity_history_integrity_108' AND contype='c' AND convalidated
    AND regexp_replace(pg_get_constraintdef(oid),'[[:space:]]','','g') IN (
      regexp_replace($check$CHECK (((action)::text = ANY (ARRAY[('created'::character varying)::text, ('updated'::character varying)::text, ('canceled'::character varying)::text])))$check$,'[[:space:]]','','g'),
      regexp_replace($check$CHECK (((action)::text = ANY ((ARRAY['created'::character varying, 'updated'::character varying, 'canceled'::character varying])::text[])))$check$,'[[:space:]]','','g')))
  THEN RAISE EXCEPTION 'Unexpected F06 history action CHECK'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.coop_activities'::regclass
    AND tgname='coop_activity_transition' AND tgfoid='public.coop_activity_guard()'::regprocedure AND tgtype=27 AND tgenabled='O')
    OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.coop_activity_history'::regclass
      AND tgname='coop_activity_history_immutable' AND tgfoid='public.coop_activity_history_guard()'::regprocedure AND tgtype=27 AND tgenabled='O')
    OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.coop_activity_history'::regclass
      AND tgname='coop_activity_history_no_truncate' AND tgfoid='public.coop_activity_history_guard()'::regprocedure AND tgtype=34 AND tgenabled='O')
  THEN RAISE EXCEPTION 'Required F06 history/transition protection missing'; END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND
    ((tgrelid='public.coop_activities'::regclass AND tgname NOT IN ('coop_activity_transition','coop_activity_admin_creator_immutable'))
      OR (tgrelid='public.coop_activity_history'::regclass AND tgname NOT IN ('coop_activity_history_immutable','coop_activity_history_no_truncate'))))
  THEN RAISE EXCEPTION 'Custom F06 trigger requires review'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('public.coop_activities'::regclass,'public.coop_activity_history'::regclass,
      'public.coop_activity_targets'::regclass,'public.coop_activity_groups'::regclass,'public.coop_activity_group_history'::regclass) AND relrowsecurity)
  THEN RAISE EXCEPTION 'F06 RLS requires review'; END IF;
END $preflight$;

CREATE TEMP TABLE f06_before (table_name text PRIMARY KEY, row_count bigint, digest text) ON COMMIT DROP;
DO $capture$
DECLARE resource text;
BEGIN
  FOREACH resource IN ARRAY ARRAY['coop_activities','coop_activity_history','coop_activity_targets','coop_activity_groups','coop_activity_group_history'] LOOP
    EXECUTE format('INSERT INTO pg_temp.f06_before SELECT %L,count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'''' ORDER BY md5(to_jsonb(t)::text)),'''')) FROM public.%I t',resource,resource);
  END LOOP;
END $capture$;

-- History keeps the original activity UUID as evidence, even when the live row is gone.
-- Never SET NULL/CASCADE or edit existing immutable snapshots.
ALTER TABLE public.coop_activity_history DROP CONSTRAINT coop_activity_history_activity_id_fkey;
ALTER TABLE public.coop_activity_history DROP CONSTRAINT coop_activity_history_integrity_108;
ALTER TABLE public.coop_activity_history ADD CONSTRAINT coop_activity_history_integrity_108 CHECK (action IN ('created','updated','canceled','deleted'));
CREATE OR REPLACE FUNCTION public.coop_activity_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF TG_OP='DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.coop_activity_history h
      WHERE h.activity_id=OLD.id AND h.version::bigint=OLD.version::bigint+1 AND h.action='deleted'
        AND h.snapshot->>'id'=OLD.id::text AND h.snapshot->>'version'=OLD.version::text
        AND h.snapshot->>'creation_key'=OLD.creation_key::text
        AND h.snapshot->>'status'=OLD.status
        AND (h.snapshot->>'published_at')::timestamptz IS NOT DISTINCT FROM OLD.published_at)
    THEN RAISE EXCEPTION 'Activity deletion requires retained history'; END IF;
    RETURN OLD;
  END IF;
  IF OLD.status='canceled' OR NEW.version<>OLD.version+1 OR
    (NEW.id,NEW.created_by,NEW.creation_key,NEW.creation_hash,NEW.created_at) IS DISTINCT FROM
    (OLD.id,OLD.created_by,OLD.creation_key,OLD.creation_hash,OLD.created_at) OR
    (OLD.published_at IS NOT NULL AND NEW.published_at IS DISTINCT FROM OLD.published_at)
  THEN RAISE EXCEPTION 'Invalid activity transition'; END IF;
  RETURN NEW;
END
$function$;

DO $postflight$
DECLARE resource text; actual_count bigint; actual_digest text; expected record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.coop_activity_history'::regclass
    AND confrelid='public.coop_activities'::regclass AND contype='f')
  THEN RAISE EXCEPTION 'Unexpected retained history FK after F06 transition'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid='public.coop_activity_guard()'::regprocedure
    AND prosrc=$new$
BEGIN
  IF TG_OP='DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.coop_activity_history h
      WHERE h.activity_id=OLD.id AND h.version::bigint=OLD.version::bigint+1 AND h.action='deleted'
        AND h.snapshot->>'id'=OLD.id::text AND h.snapshot->>'version'=OLD.version::text
        AND h.snapshot->>'creation_key'=OLD.creation_key::text
        AND h.snapshot->>'status'=OLD.status
        AND (h.snapshot->>'published_at')::timestamptz IS NOT DISTINCT FROM OLD.published_at)
    THEN RAISE EXCEPTION 'Activity deletion requires retained history'; END IF;
    RETURN OLD;
  END IF;
  IF OLD.status='canceled' OR NEW.version<>OLD.version+1 OR
    (NEW.id,NEW.created_by,NEW.creation_key,NEW.creation_hash,NEW.created_at) IS DISTINCT FROM
    (OLD.id,OLD.created_by,OLD.creation_key,OLD.creation_hash,OLD.created_at) OR
    (OLD.published_at IS NOT NULL AND NEW.published_at IS DISTINCT FROM OLD.published_at)
  THEN RAISE EXCEPTION 'Invalid activity transition'; END IF;
  RETURN NEW;
END
$new$ AND proconfig=ARRAY['search_path=pg_catalog'])
  THEN RAISE EXCEPTION 'F06 guard postflight failed'; END IF;
  FOR expected IN SELECT * FROM pg_temp.f06_before LOOP
    resource:=expected.table_name;
    EXECUTE format('SELECT count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'''' ORDER BY md5(to_jsonb(t)::text)),'''')) FROM public.%I t',resource)
      INTO actual_count,actual_digest;
    IF actual_count IS DISTINCT FROM expected.row_count OR actual_digest IS DISTINCT FROM expected.digest
    THEN RAISE EXCEPTION 'F06 row preservation check failed: %',resource; END IF;
  END LOOP;
END $postflight$;
COMMIT;

