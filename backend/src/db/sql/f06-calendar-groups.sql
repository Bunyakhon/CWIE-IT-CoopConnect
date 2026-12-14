-- F06 calendar groups only. User-owned activation; previous C04/F06 SQL files stay unchanged.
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
  THEN RAISE EXCEPTION 'F06 group activation target refused'; END IF;
END $target$;
SELECT pg_advisory_xact_lock(624061107);
LOCK TABLE public.coop_activity_groups,public.coop_activity_group_history,public.coop_activity_targets,
  public.coop_activities,public.coop_activity_history IN ACCESS EXCLUSIVE MODE;
DO $preflight$
DECLARE history_fk record; fk_count integer;
BEGIN
  SELECT count(*) INTO fk_count FROM pg_constraint WHERE conrelid='public.coop_activity_group_history'::regclass
    AND confrelid='public.coop_activity_groups'::regclass AND contype='f';
  IF fk_count<>1 THEN RAISE EXCEPTION 'Unexpected or already transitioned group history FK'; END IF;
  SELECT k.conname INTO history_fk FROM pg_constraint k
    WHERE k.conrelid='public.coop_activity_group_history'::regclass AND k.confrelid='public.coop_activity_groups'::regclass
      AND k.contype='f' AND k.convalidated AND NOT k.condeferrable AND k.confdeltype='r' AND k.confupdtype='a'
      AND ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY x(num,ord)
        JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=x.num ORDER BY ord)=ARRAY['group_id']::text[]
      AND ARRAY(SELECT a.attname::text FROM unnest(k.confkey) WITH ORDINALITY x(num,ord)
        JOIN pg_attribute a ON a.attrelid=k.confrelid AND a.attnum=x.num ORDER BY ord)=ARRAY['id']::text[];
  IF history_fk.conname IS NULL THEN RAISE EXCEPTION 'Unexpected group history relationship'; END IF;
  PERFORM set_config('cwie.f06_group_history_fk',history_fk.conname,true);
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.coop_activity_group_history'::regclass
    AND conname='coop_activity_group_history_action_check' AND contype='c' AND convalidated
    AND regexp_replace(pg_get_constraintdef(oid),'[[:space:]]','','g') IN (
      regexp_replace($old$CHECK (((action)::text = ANY ((ARRAY['created'::character varying, 'updated'::character varying])::text[])))$old$,'[[:space:]]','','g'),
      regexp_replace($old$CHECK (((action)::text = ANY (ARRAY[('created'::character varying)::text, ('updated'::character varying)::text])))$old$,'[[:space:]]','','g')))
  THEN RAISE EXCEPTION 'Unexpected group history action CHECK'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.coop_activity_group_history'::regclass
    AND tgname='coop_activity_group_history_immutable' AND tgfoid='public.coop_activity_group_history_guard()'::regprocedure AND tgtype=27 AND tgenabled='O')
    OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.coop_activity_group_history'::regclass
      AND tgname='coop_activity_group_history_no_truncate' AND tgfoid='public.coop_activity_group_history_guard()'::regprocedure AND tgtype=34 AND tgenabled='O')
  THEN RAISE EXCEPTION 'Required immutable group history protections missing'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.coop_activity_group_history'::regclass
    AND attname::text='group_id' AND atttypid='uuid'::regtype AND attnotnull AND NOT attisdropped)
  THEN RAISE EXCEPTION 'Unexpected retained group UUID'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('public.coop_activity_groups'::regclass,'public.coop_activity_group_history'::regclass,
    'public.coop_activity_targets'::regclass,'public.coop_activities'::regclass,'public.coop_activity_history'::regclass) AND relrowsecurity)
  THEN RAISE EXCEPTION 'F06 RLS requires review'; END IF;
END $preflight$;
CREATE TEMP TABLE f06_group_before(table_name text PRIMARY KEY,row_count bigint,digest text) ON COMMIT DROP;
DO $capture$
DECLARE resource text;
BEGIN
  FOREACH resource IN ARRAY ARRAY['coop_activity_groups','coop_activity_group_history','coop_activity_targets','coop_activities','coop_activity_history'] LOOP
    EXECUTE format('INSERT INTO pg_temp.f06_group_before SELECT %L,count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'''' ORDER BY md5(to_jsonb(t)::text)),'''')) FROM public.%I t',resource,resource);
  END LOOP;
END $capture$;
-- Retain immutable snapshots and the original non-null UUID; never SET NULL/CASCADE.
DO $apply$
BEGIN
  EXECUTE format('ALTER TABLE public.coop_activity_group_history DROP CONSTRAINT %I',current_setting('cwie.f06_group_history_fk'));
END $apply$;
ALTER TABLE public.coop_activity_group_history DROP CONSTRAINT coop_activity_group_history_action_check;
ALTER TABLE public.coop_activity_group_history ADD CONSTRAINT coop_activity_group_history_action_check CHECK (action IN ('created','updated','deleted'));
DO $postflight$
DECLARE expected record; actual_count bigint; actual_digest text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.coop_activity_group_history'::regclass
    AND confrelid='public.coop_activity_groups'::regclass AND contype='f')
  THEN RAISE EXCEPTION 'Group history FK still present'; END IF;
  FOR expected IN SELECT * FROM pg_temp.f06_group_before LOOP
    EXECUTE format('SELECT count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'''' ORDER BY md5(to_jsonb(t)::text)),'''')) FROM public.%I t',expected.table_name)
      INTO actual_count,actual_digest;
    IF actual_count IS DISTINCT FROM expected.row_count OR actual_digest IS DISTINCT FROM expected.digest
    THEN RAISE EXCEPTION 'F06 group row preservation failed: %',expected.table_name; END IF;
  END LOOP;
END $postflight$;
COMMIT;
