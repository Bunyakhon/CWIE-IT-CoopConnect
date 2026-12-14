-- User-owned, one-time transition for existing local PostgreSQL 16/cwie_system.
-- Stop Backend first. No student/history/audit writes, reset, seeding or FK changes.
-- Fresh model-driven initialization already uses the new CHECK definitions.
\set ON_ERROR_STOP on
SELECT set_config('cwie.confirm', :'confirm', false);
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL search_path = public, pg_catalog;
DO $target$
BEGIN
  IF current_database() <> 'cwie_system' OR current_setting('cwie.confirm') <> 'cwie_system'
    OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
    OR current_schema() <> 'public' OR pg_is_in_recovery() OR inet_server_addr() IS NOT NULL
  THEN RAISE EXCEPTION 'C04 transition target refused'; END IF;
END $target$;
SELECT pg_advisory_xact_lock(624041213);
LOCK TABLE public.coop_prerequisite_catalog_programs, public.coop_eligibility_criteria_sets,
  public.coop_prerequisite_catalog_courses IN ACCESS EXCLUSIVE MODE;
LOCK TABLE public.coop_requests, public.coop_request_prerequisite_courses,
  public.coop_request_academic_states, public.coop_request_academic_history,
  public.coop_request_eligibility_reviews, public.coop_request_reviews,
  public.staff_account_audit_logs, public.admin_audit_logs IN SHARE MODE;
DO $preflight$
DECLARE actual text;
BEGIN
  -- Known previous PostgreSQL 16 definitions from database-schema.sql:998,1022.
  -- Unknown/custom/partially applied contracts stop here; never weaken them.
  SELECT pg_get_constraintdef(oid) INTO actual FROM pg_constraint
    WHERE conrelid='public.coop_eligibility_criteria_sets'::regclass AND conname='coop_criteria_values' AND contype='c' AND convalidated;
  IF regexp_replace(actual, '\s+', ' ', 'g') IS DISTINCT FROM
    'CHECK ((((program)::text = ANY ((ARRAY[''IT''::character varying, ''INE''::character varying])::text[])) AND ((academic_year >= 1) AND (academic_year <= 9999)) AND ((gpax_threshold >= 0.00) AND (gpax_threshold <= 4.00)) AND ((gpax_operator)::text = ''gt''::text) AND (revision > 0) AND ((archived_at IS NULL) OR (NOT is_active))))'
  THEN RAISE EXCEPTION 'Unexpected/already transitioned C04 set CHECK; review before retry'; END IF;
  SELECT pg_get_constraintdef(oid) INTO actual FROM pg_constraint
    WHERE conrelid='public.coop_prerequisite_catalog_courses'::regclass AND conname='coop_catalog_criteria_values' AND contype='c' AND convalidated;
  IF regexp_replace(actual, '\s+', ' ', 'g') IS DISTINCT FROM
    'CHECK ((((archived_at IS NULL) OR (NOT is_active)) AND (((criteria_set_id IS NULL) AND (minimum_grade IS NULL) AND (archived_at IS NULL)) OR ((criteria_set_id IS NOT NULL) AND (minimum_grade IS NOT NULL) AND ((minimum_grade)::text = ANY ((ARRAY[''A''::character varying, ''B+''::character varying, ''B''::character varying, ''C+''::character varying, ''C''::character varying])::text[]))))))'
  THEN RAISE EXCEPTION 'Unexpected/already transitioned C04 course CHECK; review before retry'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.contype='f' AND k.convalidated
    AND k.conrelid='public.coop_requests'::regclass AND k.confrelid='public.coop_eligibility_criteria_sets'::regclass
    AND k.confdeltype='r' AND k.confupdtype='r'
    AND k.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=k.conrelid AND attname='eligibility_criteria_set_id')]::smallint[]
    AND k.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=k.confrelid AND attname='id')]::smallint[])
  THEN RAISE EXCEPTION 'Student criteria FK must remain RESTRICT'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.contype='f' AND k.convalidated
    AND k.conrelid='public.coop_prerequisite_catalog_courses'::regclass AND k.conname='coop_catalog_set_program_fk'
    AND k.confrelid='public.coop_eligibility_criteria_sets'::regclass AND k.confdeltype='r' AND k.confupdtype='r'
    AND ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY x(num,ord)
      JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=x.num ORDER BY x.ord)=ARRAY['criteria_set_id','program']
    AND ARRAY(SELECT a.attname::text FROM unnest(k.confkey) WITH ORDINALITY x(num,ord)
      JOIN pg_attribute a ON a.attrelid=k.confrelid AND a.attnum=x.num ORDER BY x.ord)=ARRAY['id','program'])
  THEN RAISE EXCEPTION 'Unexpected Catalog set/program relationship'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
    WHERE t.tgrelid='public.coop_requests'::regclass AND t.tgname='c04_request_snapshot_guard'
      AND t.tgenabled='O' AND p.proname='c04_request_snapshot_guard')
  THEN RAISE EXCEPTION 'Immutable student snapshot guard is required'; END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid IN ('public.coop_eligibility_criteria_sets'::regclass,
    'public.coop_prerequisite_catalog_courses'::regclass) AND NOT tgisinternal)
  THEN RAISE EXCEPTION 'Custom Catalog triggers require review before conversion'; END IF;
  IF EXISTS (SELECT 1 FROM public.coop_prerequisite_catalog_courses WHERE archived_at IS NOT NULL AND version>=2147483647)
    OR EXISTS (SELECT 1 FROM public.coop_eligibility_criteria_sets s WHERE revision>=2147483647
      AND (s.archived_at IS NOT NULL OR EXISTS (SELECT 1 FROM public.coop_prerequisite_catalog_courses c WHERE c.criteria_set_id=s.id AND c.archived_at IS NOT NULL)))
  THEN RAISE EXCEPTION 'C04 revision limit requires review'; END IF;
END $preflight$;
-- Temporary evidence stays inside this transaction/session; never printed.
CREATE TEMP TABLE c04_protected_before(table_name text PRIMARY KEY, fingerprint text NOT NULL) ON COMMIT DROP;
DO $preserve$
DECLARE tab text; fingerprint text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['coop_requests','coop_request_prerequisite_courses','coop_request_academic_states',
    'coop_request_academic_history','coop_request_eligibility_reviews','coop_request_reviews','staff_account_audit_logs','admin_audit_logs'] LOOP
    EXECUTE format('SELECT md5(coalesce(string_agg(md5(to_jsonb(t)::text), '''' ORDER BY md5(to_jsonb(t)::text)), '''')) FROM public.%I t', tab) INTO fingerprint;
    INSERT INTO pg_temp.c04_protected_before VALUES(tab,fingerprint);
  END LOOP;
END $preserve$;
CREATE TEMP TABLE c04_sets_before ON COMMIT DROP AS SELECT * FROM public.coop_eligibility_criteria_sets;
CREATE TEMP TABLE c04_courses_before ON COMMIT DROP AS SELECT * FROM public.coop_prerequisite_catalog_courses;

UPDATE public.coop_prerequisite_catalog_courses SET is_active=false, archived_at=NULL,
  version=version+1, updated_at=CURRENT_TIMESTAMP WHERE archived_at IS NOT NULL;
UPDATE public.coop_eligibility_criteria_sets s SET
  is_active=CASE WHEN s.archived_at IS NOT NULL THEN false ELSE s.is_active END,
  archived_at=NULL, revision=s.revision+1, updated_at=CURRENT_TIMESTAMP
  WHERE s.archived_at IS NOT NULL OR EXISTS (SELECT 1 FROM pg_temp.c04_courses_before c
    WHERE c.criteria_set_id=s.id AND c.archived_at IS NOT NULL);

-- Retain nullable compatibility columns used by existing readers/snapshot guards.
-- Replace two existing CHECKs; no new persistent constraints/triggers or CASCADE.
ALTER TABLE public.coop_eligibility_criteria_sets DROP CONSTRAINT coop_criteria_values RESTRICT;
ALTER TABLE public.coop_eligibility_criteria_sets ADD CONSTRAINT coop_criteria_values
  CHECK (program IN ('IT','INE') AND academic_year BETWEEN 1 AND 9999 AND gpax_threshold BETWEEN 0.00 AND 4.00 AND gpax_operator='gt' AND revision>0 AND archived_at IS NULL);
ALTER TABLE public.coop_prerequisite_catalog_courses DROP CONSTRAINT coop_catalog_criteria_values RESTRICT;
ALTER TABLE public.coop_prerequisite_catalog_courses ADD CONSTRAINT coop_catalog_criteria_values
  CHECK (archived_at IS NULL AND ((criteria_set_id IS NULL AND minimum_grade IS NULL) OR (criteria_set_id IS NOT NULL AND minimum_grade IS NOT NULL AND minimum_grade IN ('A','B+','B','C+','C'))));

DO $postflight$
DECLARE evidence record; fingerprint text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.coop_eligibility_criteria_sets WHERE archived_at IS NOT NULL)
    OR EXISTS (SELECT 1 FROM public.coop_prerequisite_catalog_courses WHERE archived_at IS NOT NULL)
  THEN RAISE EXCEPTION 'Archive conversion incomplete'; END IF;
  -- Exact row identity and all fields outside the documented lifecycle metadata.
  IF EXISTS (SELECT 1 FROM pg_temp.c04_sets_before b FULL JOIN public.coop_eligibility_criteria_sets s USING(id)
    WHERE b.id IS NULL OR s.id IS NULL
      OR (to_jsonb(b)-ARRAY['is_active','archived_at','revision','updated_at']) IS DISTINCT FROM (to_jsonb(s)-ARRAY['is_active','archived_at','revision','updated_at'])
      OR s.is_active IS DISTINCT FROM (b.is_active AND b.archived_at IS NULL)
      OR s.revision<>b.revision+CASE WHEN b.archived_at IS NOT NULL OR EXISTS(SELECT 1 FROM pg_temp.c04_courses_before c WHERE c.criteria_set_id=b.id AND c.archived_at IS NOT NULL) THEN 1 ELSE 0 END)
    OR EXISTS (SELECT 1 FROM pg_temp.c04_courses_before b FULL JOIN public.coop_prerequisite_catalog_courses c USING(id)
      WHERE b.id IS NULL OR c.id IS NULL
        OR (to_jsonb(b)-ARRAY['is_active','archived_at','version','updated_at']) IS DISTINCT FROM (to_jsonb(c)-ARRAY['is_active','archived_at','version','updated_at'])
        OR c.is_active IS DISTINCT FROM (b.is_active AND b.archived_at IS NULL)
        OR c.version<>b.version+CASE WHEN b.archived_at IS NOT NULL THEN 1 ELSE 0 END)
  THEN RAISE EXCEPTION 'Catalog preservation postflight failed'; END IF;
  FOR evidence IN SELECT * FROM pg_temp.c04_protected_before LOOP
    EXECUTE format('SELECT md5(coalesce(string_agg(md5(to_jsonb(t)::text), '''' ORDER BY md5(to_jsonb(t)::text)), '''')) FROM public.%I t', evidence.table_name) INTO fingerprint;
    IF fingerprint IS DISTINCT FROM evidence.fingerprint THEN RAISE EXCEPTION 'Student/history preservation postflight failed'; END IF;
  END LOOP;
END $postflight$;
COMMIT;
