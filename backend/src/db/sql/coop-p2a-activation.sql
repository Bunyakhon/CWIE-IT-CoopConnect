-- Proposal for user review only. PostgreSQL 16.16 / cwie_system.
-- psql input requires -v confirm=cwie_system. Confirm the backup and stop all
-- application writers before applying; resume only with the compatible source.
-- Sources: CoopProjectAdvisorRequest / CoopTopicSubmissionEvidence models,
-- schemaIntegrity.js, coopAdvisingIntegrity.js, coopTopicExamIntegrity.js.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SELECT set_config('cwie.p2a_confirm', :'confirm', true);

DO $target$
BEGIN
  IF current_database() <> 'cwie_system'
     OR current_setting('cwie.p2a_confirm') <> 'cwie_system'
     OR current_setting('server_version_num')::integer <> 160016
     OR pg_is_in_recovery() THEN
    RAISE EXCEPTION 'P.2A target refused: expected confirmed cwie_system / PostgreSQL 16.16 primary';
  END IF;
END;
$target$;

-- HOLD the baseline between verification and DDL. No existing rows are edited.
LOCK TABLE public.students, public.teachers, public.coop_project_advisor_requests,
  public.coop_advising_history, public.coop_projects IN ACCESS EXCLUSIVE MODE;

DO $preflight$
DECLARE
  req oid := 'public.coop_project_advisor_requests'::regclass;
  legacy_function oid;
  target_function oid := to_regprocedure('public.week5_advising_request_guard()');
  predicate text;
BEGIN
  IF (SELECT count(*) FROM public.coop_project_advisor_requests) <> 0
     OR (SELECT count(*) FROM public.coop_advising_history) <> 1
     OR (SELECT count(*) FROM public.coop_projects) <> 0
     OR EXISTS (SELECT 1 FROM public.students WHERE track = 'co_op'
                  AND coop_advisor_teacher_id IS DISTINCT FROM supervisor_teacher_id) THEN
    RAISE EXCEPTION 'P.2A verified baseline changed; stop and review without applying';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = req AND NOT attisdropped AND attnum > 0
               AND attname = 'replacement_teacher_id')
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE
                 (conrelid = req AND conname IN ('week5_replacement_teacher', 'coop_project_advisor_requests_replacement_teacher_id_fkey'))
                 OR (conrelid = 'public.students'::regclass AND conname = 'week5_project_supervisor_pair'))
     OR to_regclass('public.week5_one_pending_assignment') IS NOT NULL
     OR to_regclass('public.week5_one_confirmed_assignment') IS NOT NULL
     OR to_regclass('public.coop_topic_submission_evidence') IS NOT NULL
     OR to_regprocedure('public.co09_submission_evidence_guard()') IS NOT NULL THEN
    RAISE EXCEPTION 'P.2A object already present; stop rather than reapply or overwrite';
  END IF;

  -- Confirm both the legacy index to replace and the successor index to retain.
  SELECT regexp_replace(replace(replace(lower(pg_get_expr(i.indpred, i.indrelid)),
           '::character varying', ''), '::text', ''), '[[:space:]()]', '', 'g') INTO predicate
    FROM pg_index i
    WHERE i.indexrelid = to_regclass('public.week5_one_active_assignment') AND i.indrelid = req
      AND i.indisunique AND i.indisvalid AND i.indisready AND NOT i.indisprimary
      AND NOT i.indisexclusion AND i.indnatts = 2 AND i.indnkeyatts = 2 AND i.indexprs IS NULL
      AND pg_get_indexdef(i.indexrelid, 1, true) = 'student_id'
      AND pg_get_indexdef(i.indexrelid, 2, true) = 'assignment_type'
      AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = i.indexrelid);
  IF predicate IS NULL OR predicate NOT IN (
       'status=anyarray[''pending'',''confirmed''][]', 'status=anyarray[''confirmed'',''pending''][]',
       'status=anyarray[''pending'',''confirmed'']', 'status=anyarray[''confirmed'',''pending'']') THEN
    RAISE EXCEPTION 'Unexpected Week 5 legacy active index; inspect its definition';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid = to_regclass('public.week5_one_successor')
       AND i.indrelid = req AND i.indisunique AND i.indisvalid AND i.indisready
       AND i.indnatts = 1 AND i.indnkeyatts = 1 AND i.indpred IS NULL AND i.indexprs IS NULL
       AND pg_get_indexdef(i.indexrelid, 1, true) = 'supersedes_request_id') THEN
    RAISE EXCEPTION 'Unexpected Week 5 successor index; leave it unchanged and review';
  END IF;

  -- The target function can be replaced in place only if it serves this trigger
  -- exclusively. A differently named legacy function is left untouched.
  SELECT t.tgfoid INTO legacy_function FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE t.tgrelid = req AND t.tgname = 'week5_request_transition'
      AND t.tgtype = 19 AND t.tgenabled = 'O' AND NOT t.tgisinternal
      AND t.tgattr::text = '' AND t.tgqual IS NULL AND t.tgnargs = 0 AND t.tgconstraint = 0
      AND t.tgoldtable IS NULL AND t.tgnewtable IS NULL
      AND p.pronamespace = 'public'::regnamespace AND p.prorettype = 'pg_catalog.trigger'::regtype
      AND p.prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql');
  IF legacy_function IS NULL OR (target_function IS NOT NULL AND
       (target_function <> legacy_function OR EXISTS (SELECT 1 FROM pg_trigger t
         WHERE t.tgfoid = target_function AND (t.tgrelid <> req OR t.tgname <> 'week5_request_transition')))) THEN
    RAISE EXCEPTION 'Unexpected Week 5 transition binding; inspect before replacing';
  END IF;
  IF (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.coop_advising_history'::regclass
       AND tgenabled = 'O' AND NOT tgisinternal AND NOT tgdeferrable
       AND tgfoid = to_regprocedure('public.week5_advising_history_guard()')
       AND ((tgname = 'week5_history_immutable' AND tgtype = 27)
         OR (tgname = 'week5_history_no_truncate' AND tgtype = 34))) <> 2 THEN
    RAISE EXCEPTION 'Week 5 append-only history guards not confirmed; stop and review';
  END IF;
END;
$preflight$;

ALTER TABLE public.coop_project_advisor_requests
  ADD COLUMN replacement_teacher_id uuid,
  ADD CONSTRAINT coop_project_advisor_requests_replacement_teacher_id_fkey
    FOREIGN KEY (replacement_teacher_id) REFERENCES public.teachers(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT week5_replacement_teacher CHECK (replacement_teacher_id IS NULL OR
    (assignment_type='project_advisor' AND replacement_teacher_id<>requested_advisor_teacher_id AND origin IN ('head','chairman','admin')));
ALTER TABLE public.students ADD CONSTRAINT week5_project_supervisor_pair
  CHECK (track <> 'co_op' OR coop_advisor_teacher_id IS NOT DISTINCT FROM supervisor_teacher_id);

CREATE UNIQUE INDEX week5_one_pending_assignment ON public.coop_project_advisor_requests
  (student_id, assignment_type) WHERE status = 'pending';
CREATE UNIQUE INDEX week5_one_confirmed_assignment ON public.coop_project_advisor_requests
  (student_id, assignment_type) WHERE status = 'confirmed';
DROP INDEX public.week5_one_active_assignment RESTRICT;

CREATE OR REPLACE FUNCTION public.week5_advising_request_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF (NEW.id,NEW.student_id,NEW.requested_advisor_teacher_id,NEW.assignment_type,NEW.academic_period_id,NEW.program,NEW.origin,NEW.actor_student_id,NEW.actor_teacher_id,NEW.actor_admin_id,NEW.requested_at,NEW.created_at,NEW.supersedes_request_id,NEW.replacement_teacher_id)
        IS DISTINCT FROM (OLD.id,OLD.student_id,OLD.requested_advisor_teacher_id,OLD.assignment_type,OLD.academic_period_id,OLD.program,OLD.origin,OLD.actor_student_id,OLD.actor_teacher_id,OLD.actor_admin_id,OLD.requested_at,OLD.created_at,OLD.supersedes_request_id,OLD.replacement_teacher_id)
        OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'Use a new revision for a different assignment' USING ERRCODE='23514'; END IF;
      IF OLD.status IN ('cancelled','rejected','superseded') OR (OLD.status='confirmed' AND NEW.status NOT IN ('confirmed','cancelled','superseded'))
        THEN RAISE EXCEPTION 'Invalid assignment transition' USING ERRCODE='23514'; END IF;
      IF OLD.confirmed_at IS NOT NULL AND (NEW.confirmed_at,NEW.confirmed_by_teacher_id,NEW.confirmed_by_admin_id) IS DISTINCT FROM (OLD.confirmed_at,OLD.confirmed_by_teacher_id,OLD.confirmed_by_admin_id)
        THEN RAISE EXCEPTION 'Confirmation evidence must be preserved' USING ERRCODE='23514'; END IF;
      IF OLD.student_confirmed_at IS NOT NULL AND (NEW.student_confirmed_at,NEW.student_confirmed_by_admin_id) IS DISTINCT FROM (OLD.student_confirmed_at,OLD.student_confirmed_by_admin_id)
        THEN RAISE EXCEPTION 'Student confirmation evidence must be preserved' USING ERRCODE='23514'; END IF;
      RETURN NEW;
    END; $$;
CREATE OR REPLACE TRIGGER week5_request_transition BEFORE UPDATE ON public.coop_project_advisor_requests
  FOR EACH ROW EXECUTE FUNCTION public.week5_advising_request_guard();

CREATE TABLE public.coop_topic_submission_evidence (
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  classification varchar(16) NOT NULL,
  source varchar(24) NOT NULL,
  recorded_at timestamptz NOT NULL,
  snapshot jsonb NOT NULL,
  PRIMARY KEY (student_id, classification),
  CONSTRAINT co09_evidence_source CHECK (jsonb_typeof(snapshot)='object' AND (
      (source='official_submit' AND classification='SUBMITTED' AND (snapshot #>> '{actor,id}') IS NOT DISTINCT FROM student_id::text AND (snapshot #>> '{actor,role}') IS NOT DISTINCT FROM 'student')
      OR (source='verified_register' AND classification IN ('NOT_SUBMITTED','SUBMITTED')
        AND length(btrim(COALESCE(snapshot->>'source_reference','')))>0 AND length(btrim(COALESCE(snapshot->>'verified_by','')))>0)))
);
CREATE FUNCTION public.co09_submission_evidence_guard() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN RAISE EXCEPTION 'CO-09 submission evidence is append-only'; END; $$;
CREATE TRIGGER co09_submission_evidence_immutable BEFORE UPDATE OR DELETE ON public.coop_topic_submission_evidence
  FOR EACH ROW EXECUTE FUNCTION public.co09_submission_evidence_guard();
CREATE TRIGGER co09_submission_evidence_no_truncate BEFORE TRUNCATE ON public.coop_topic_submission_evidence
  FOR EACH STATEMENT EXECUTE FUNCTION public.co09_submission_evidence_guard();

DO $postflight$
BEGIN
  IF EXISTS (SELECT 1 FROM public.coop_topic_submission_evidence)
     OR EXISTS (SELECT 1 FROM public.coop_project_advisor_requests)
     OR EXISTS (SELECT 1 FROM public.coop_projects)
     OR (SELECT count(*) FROM public.coop_advising_history) <> 1
     OR to_regclass('public.week5_one_active_assignment') IS NOT NULL
     OR (SELECT count(*) FROM pg_index WHERE indrelid = 'public.coop_project_advisor_requests'::regclass
       AND indisunique AND indisvalid AND indisready
       AND indexrelid IN ('public.week5_one_pending_assignment'::regclass,
                          'public.week5_one_confirmed_assignment'::regclass, 'public.week5_one_successor'::regclass)) <> 3
     OR (SELECT count(*) FROM pg_constraint WHERE convalidated AND (
           (conrelid = 'public.coop_project_advisor_requests'::regclass AND (
             (contype = 'c' AND conname = 'week5_replacement_teacher') OR
             (contype = 'f' AND conname = 'coop_project_advisor_requests_replacement_teacher_id_fkey'
               AND confrelid = 'public.teachers'::regclass AND confdeltype = 'r' AND confupdtype = 'c')))
           OR (conrelid = 'public.students'::regclass AND contype = 'c' AND conname = 'week5_project_supervisor_pair')
           OR (conrelid = 'public.coop_topic_submission_evidence'::regclass AND (
             (contype = 'c' AND conname = 'co09_evidence_source') OR contype = 'p' OR
             (contype = 'f' AND confrelid = 'public.students'::regclass AND confdeltype = 'r' AND confupdtype = 'r'))))) <> 6
     OR (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled = 'O' AND (
           (tgrelid = 'public.coop_project_advisor_requests'::regclass AND tgname = 'week5_request_transition'
             AND tgtype = 19 AND tgfoid = 'public.week5_advising_request_guard()'::regprocedure)
           OR (tgrelid = 'public.coop_topic_submission_evidence'::regclass
             AND tgfoid = 'public.co09_submission_evidence_guard()'::regprocedure
             AND ((tgname = 'co09_submission_evidence_immutable' AND tgtype = 27)
               OR (tgname = 'co09_submission_evidence_no_truncate' AND tgtype = 34))))) <> 3 THEN
    RAISE EXCEPTION 'P.2A schema postflight failed; transaction must not commit';
  END IF;
END;
$postflight$;

COMMIT;
-- Absence of evidence remains UNKNOWN; do not seed NOT_SUBMITTED.
-- After COMMIT and live writes, do not restore the legacy index or remove the
-- evidence table via a down script. Use an approved forward correction or backup.
