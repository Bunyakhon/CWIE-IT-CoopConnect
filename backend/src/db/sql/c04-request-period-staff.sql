-- C04 only: allow the real Staff actor to configure coop.request_period.
-- User-owned activation. Do not rerun the three previously applied C04/F06 files.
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
  THEN RAISE EXCEPTION 'C04 request-period target refused'; END IF;
END $target$;
LOCK TABLE public.system_settings IN ACCESS EXCLUSIVE MODE;
DO $preflight$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.system_settings'::regclass
      AND attname='updated_by_staff' AND NOT attisdropped)
    OR EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.system_settings'::regclass AND conname='system_settings_coop_period_actor')
  THEN RAISE EXCEPTION 'C04 request-period migration already applied or unexpected drift'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.system_settings'::regclass
      AND attname='updated_by' AND atttypid='uuid'::regtype AND attnotnull AND NOT attisdropped)
    OR NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid='public.system_settings'::regclass
      AND k.confrelid='public.super_admins'::regclass AND k.contype='f' AND k.convalidated
      AND NOT k.condeferrable AND k.confdeltype='r' AND k.confupdtype='r'
      AND ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY x(num,ord)
        JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=x.num ORDER BY ord)=ARRAY['updated_by']::text[]
      AND ARRAY(SELECT a.attname::text FROM unnest(k.confkey) WITH ORDINALITY x(num,ord)
        JOIN pg_attribute a ON a.attrelid=k.confrelid AND a.attnum=x.num ORDER BY ord)=ARRAY['id']::text[])
  THEN RAISE EXCEPTION 'Unexpected existing setting actor contract'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.department_staffs'::regclass
      AND attname='id' AND atttypid='uuid'::regtype AND attnotnull AND NOT attisdropped)
    OR EXISTS (SELECT 1 FROM public.system_settings WHERE updated_by IS NULL)
    OR EXISTS (SELECT 1 FROM pg_class WHERE oid='public.system_settings'::regclass AND (relrowsecurity OR relforcerowsecurity))
  THEN RAISE EXCEPTION 'C04 setting schema/data/RLS needs review'; END IF;
  PERFORM set_config('cwie.c04_settings_before',
    (SELECT md5(coalesce(string_agg(to_jsonb(s)::text,E'\n' ORDER BY key),'')) FROM public.system_settings s),true);
END $preflight$;

ALTER TABLE public.system_settings ADD COLUMN updated_by_staff uuid;
ALTER TABLE public.system_settings ALTER COLUMN updated_by DROP NOT NULL;
ALTER TABLE public.system_settings ADD CONSTRAINT system_settings_updated_by_staff_fkey
  FOREIGN KEY (updated_by_staff) REFERENCES public.department_staffs(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE public.system_settings ADD CONSTRAINT system_settings_coop_period_actor
  CHECK ((updated_by IS NOT NULL AND updated_by_staff IS NULL) OR (key='coop.request_period' AND updated_by IS NULL AND updated_by_staff IS NOT NULL));

DO $postflight$
BEGIN
  IF current_setting('cwie.c04_settings_before') IS DISTINCT FROM
    (SELECT md5(coalesce(string_agg((to_jsonb(s)-'updated_by_staff')::text,E'\n' ORDER BY key),'')) FROM public.system_settings s)
    OR EXISTS (SELECT 1 FROM public.system_settings WHERE updated_by_staff IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.system_settings'::regclass
      AND conname='system_settings_coop_period_actor' AND contype='c' AND convalidated)
  THEN RAISE EXCEPTION 'C04 setting preservation check failed'; END IF;
END $postflight$;
COMMIT;
-- No data DML, accounts, grants, backfill, snapshot/history changes or new triggers.
