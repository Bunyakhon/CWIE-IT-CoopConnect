-- One-time NON-DESTRUCTIVE transition for the existing local development DB.
-- Run only through the local Compose postgres service, with backend stopped.
-- Required psql argument: -v confirm=cwie_system. No data is deleted here.

\set ON_ERROR_STOP on

\if :{?confirm}
\else
  \echo Explicit -v confirm=cwie_system is required.
  \quit 1
\endif

SELECT :'confirm' = 'cwie_system' AS target_confirmed \gset

\if :target_confirmed
\else
  \echo Target confirmation refused.
  \quit 1
\endif

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public;

DO $transition$
DECLARE
  prior_function record;
  trigger_row record;
  fk record;
  fk_count integer := 0;
  fk_fields text[] := ARRAY[]::text[];
  table_name text;
  fingerprint text;
  before_rows jsonb := '{}'::jsonb;

  protected_tables text[] := ARRAY[
    'teachers',
    'department_staffs',
    'super_admins',
    'coop_prerequisite_catalog_programs',
    'coop_prerequisite_catalog_courses',
    'coop_prerequisite_catalog_grants'
  ];

BEGIN

  IF current_database() <> 'cwie_system'
    OR current_schema() <> 'public'
    OR current_setting('server_version_num')::int
      NOT BETWEEN 160000 AND 169999
    OR pg_is_in_recovery()
  THEN
    RAISE EXCEPTION
      'Expected the confirmed local development PostgreSQL 16 cwie_system target';
  END IF;

  PERFORM pg_advisory_xact_lock(624061016);

  LOCK TABLE
    public.companies,
    public.company_access_tokens,
    public.job_submissions
  IN ACCESS EXCLUSIVE MODE;

  LOCK TABLE
    public.teachers,
    public.department_staffs,
    public.super_admins,
    public.coop_prerequisite_catalog_programs,
    public.coop_prerequisite_catalog_courses,
    public.coop_prerequisite_catalog_grants
  IN SHARE MODE;

  FOREACH table_name IN ARRAY protected_tables
  LOOP

    EXECUTE format(
      'SELECT md5(COALESCE(string_agg(md5(t::text),'''' ORDER BY md5(t::text)),'''')) FROM public.%I t',
      table_name
    )
    INTO fingerprint;

    before_rows :=
      before_rows || jsonb_build_object(
        table_name,
        fingerprint
      );

  END LOOP;

  SELECT
    p.prosrc,
    p.prorettype,
    p.prosecdef,
    p.proconfig,
    p.provolatile,
    l.lanname
  INTO prior_function
  FROM pg_proc p
  JOIN pg_language l ON l.oid = p.prolang
  WHERE p.oid = to_regprocedure(
    'public.f05_resource_delete_guard()'
  );

  IF FOUND AND (
    prior_function.prorettype <> 'trigger'::regtype
    OR prior_function.prosecdef
    OR prior_function.lanname <> 'plpgsql'
    OR prior_function.provolatile <> 'v'
    OR prior_function.proconfig IS NULL
    OR NOT (
      prior_function.proconfig =
        ARRAY['search_path=pg_catalog, public']
      OR prior_function.proconfig =
        ARRAY['search_path=pg_catalog,public']
    )
    OR md5(
      btrim(
        replace(
          prior_function.prosrc,
          E'\r\n',
          E'\n'
        ),
        E' \t\n\r'
      )
    ) <> 'd1678fb5e769ac8c8e6ee7b93f908d35'
  )
  THEN
    RAISE EXCEPTION
      'Unknown resource delete guard definition; manual review required';
  END IF;

  FOR trigger_row IN
    SELECT
      t.tgname,
      t.tgtype,
      t.tgfoid
    FROM pg_trigger t
    WHERE NOT t.tgisinternal
      AND (
        (
          t.tgrelid = 'public.companies'::regclass
          AND t.tgname = 'f05_company_delete_guard'
        )
        OR
        (
          t.tgrelid = 'public.job_postings'::regclass
          AND t.tgname = 'f05_job_delete_guard'
        )
      )
  LOOP

    IF trigger_row.tgtype <> 11
      OR trigger_row.tgfoid IS DISTINCT FROM
        to_regprocedure(
          'public.f05_resource_delete_guard()'
        )::oid
    THEN
      RAISE EXCEPTION
        'Unknown delete trigger contract; manual review required';
    END IF;

  END LOOP;

  -- Native FKs retain history/ownership restrictions.
  -- Only disposable login tokens follow their company/submission.
  -- Keep existing constraint names and validation.

  FOR fk IN
    SELECT
      c.*,
      a.attname AS source_field
    FROM pg_constraint c
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid
      AND a.attnum = c.conkey[1]
      AND NOT a.attisdropped
    WHERE c.conrelid =
      'public.company_access_tokens'::regclass
      AND c.contype = 'f'
      AND cardinality(c.conkey) = 1
      AND a.attname IN (
        'company_id',
        'job_submission_id'
      )
  LOOP

    fk_count := fk_count + 1;

    IF fk.source_field = ANY(fk_fields)

      OR fk.confrelid <> (
        CASE
          WHEN fk.source_field = 'company_id'
            THEN 'public.companies'::regclass
          ELSE 'public.job_submissions'::regclass
        END
      )

      OR fk.confkey <> ARRAY[
        (
          SELECT attnum
          FROM pg_attribute
          WHERE attrelid = fk.confrelid
            AND attname = 'id'
            AND NOT attisdropped
        )
      ]::smallint[]

      OR fk.confdeltype NOT IN ('r', 'c')
      OR fk.confupdtype <> 'c'
      OR fk.confmatchtype <> 's'
      OR NOT fk.convalidated
      OR fk.condeferrable
      OR fk.condeferred

    THEN
      RAISE EXCEPTION
        'Unknown access token ownership FK; manual review required';
    END IF;

    fk_fields := array_append(
      fk_fields,
      fk.source_field::text
    );

    IF fk.confdeltype <> 'c'
    THEN

      EXECUTE format(
        'ALTER TABLE public.company_access_tokens DROP CONSTRAINT %I RESTRICT',
        fk.conname
      );

      EXECUTE format(
        'ALTER TABLE public.company_access_tokens
         ADD CONSTRAINT %I
         FOREIGN KEY (%I)
         REFERENCES public.%I(id)
         ON UPDATE CASCADE
         ON DELETE CASCADE',
        fk.conname,
        fk.source_field,
        CASE
          WHEN fk.source_field = 'company_id'
            THEN 'companies'
          ELSE 'job_submissions'
        END
      );

    END IF;

  END LOOP;

  IF fk_count <> 2
  THEN
    RAISE EXCEPTION
      'Expected two access token ownership FKs; manual review required';
  END IF;

  DROP TRIGGER IF EXISTS
    f05_company_delete_guard
    ON public.companies;

  DROP TRIGGER IF EXISTS
    f05_job_delete_guard
    ON public.job_postings;

  DROP FUNCTION IF EXISTS
    public.f05_resource_delete_guard()
    RESTRICT;

  FOREACH table_name IN ARRAY protected_tables
  LOOP

    EXECUTE format(
      'SELECT md5(COALESCE(string_agg(md5(t::text),'''' ORDER BY md5(t::text)),'''')) FROM public.%I t',
      table_name
    )
    INTO fingerprint;

    IF fingerprint IS DISTINCT FROM
      (before_rows ->> table_name)
    THEN
      RAISE EXCEPTION
        'Protected data changed during transition; transaction refused';
    END IF;

  END LOOP;

END;
$transition$;

COMMIT;

-- Safe postflight:
-- No names, emails, credential hashes, tokens or row payloads.

SELECT
  (SELECT count(*) FROM public.teachers)
    AS teachers,

  (SELECT count(*) FROM public.department_staffs)
    AS staff,

  (SELECT count(*) FROM public.coop_prerequisite_catalog_programs)
    AS programs,

  (SELECT count(*) FROM public.coop_prerequisite_catalog_courses)
    AS courses,

  (SELECT count(*) FROM public.coop_prerequisite_catalog_grants)
    AS grants;

SELECT
  conname,
  confdeltype,
  confupdtype
FROM pg_constraint
WHERE conrelid =
  'public.company_access_tokens'::regclass
  AND contype = 'f';

SELECT
  to_regprocedure(
    'public.f05_resource_delete_guard()'
  ) IS NULL AS redundant_guard_removed;