-- Week 5 forward-only proposal. User applies once after Preflight, with app writers stopped.
-- No seed/grant/backfill of confirmations; existing advisor pointers and downstream rows are preserved.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='90s';
DO $$ BEGIN
 IF current_database()<>'intern_system' OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999 THEN RAISE EXCEPTION 'Expected PostgreSQL 16 intern_system'; END IF;
 IF to_regclass('public.coop_project_advisor_requests') IS NULL OR to_regclass('public.coop_academic_periods') IS NULL OR to_regclass('public.super_admins') IS NULL THEN RAISE EXCEPTION 'Required existing schema is missing'; END IF;
 IF to_regclass('public.coop_chairman_assignments') IS NOT NULL OR to_regclass('public.coop_advising_history') IS NOT NULL OR EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='students' AND column_name='supervisor_teacher_id') THEN RAISE EXCEPTION 'Week 5 already applied or partial schema exists; review manually'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE c.oid=to_regclass('public.project_advisor_one_current_per_student') AND i.indrelid='public.coop_project_advisor_requests'::regclass AND i.indisunique AND i.indisvalid AND i.indnkeyatts=1 AND (SELECT a.attname::text FROM pg_attribute a WHERE a.attrelid=i.indrelid AND a.attnum=i.indkey[0])='student_id') THEN RAISE EXCEPTION 'Existing request uniqueness contract needs review'; END IF;
 IF (SELECT count(*) FROM pg_constraint WHERE conrelid='public.coop_project_advisor_requests'::regclass AND conname IN ('project_advisor_request_state_check','project_advisor_request_time_check'))<>2 THEN RAISE EXCEPTION 'Existing request checks need review'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.super_admins'::regclass AND conname='super_admin_permissions_check' AND contype='c') THEN RAISE EXCEPTION 'Admin permission contract is missing'; END IF;
END $$;
LOCK TABLE public.students,public.teachers,public.coop_project_advisor_requests,public.super_admins IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.students ADD COLUMN supervisor_teacher_id uuid REFERENCES public.teachers(id) ON UPDATE CASCADE ON DELETE SET NULL;
ALTER TABLE public.coop_project_advisor_requests ADD COLUMN assignment_type varchar(20) NOT NULL DEFAULT 'project_advisor',
 ADD COLUMN program varchar(3) REFERENCES public.coop_prerequisite_catalog_programs(program) ON UPDATE CASCADE ON DELETE RESTRICT,
 ADD COLUMN version integer NOT NULL DEFAULT 1,
 ADD COLUMN origin varchar(16) NOT NULL DEFAULT 'legacy',
 ADD COLUMN actor_student_id uuid REFERENCES public.students(id) ON UPDATE CASCADE ON DELETE RESTRICT,
 ADD COLUMN actor_teacher_id uuid REFERENCES public.teachers(id) ON UPDATE CASCADE ON DELETE RESTRICT,
 ADD COLUMN actor_admin_id uuid REFERENCES public.super_admins(id) ON UPDATE CASCADE ON DELETE RESTRICT,
 ADD COLUMN confirmed_by_teacher_id uuid REFERENCES public.teachers(id) ON UPDATE CASCADE ON DELETE RESTRICT,
 ADD COLUMN confirmed_by_admin_id uuid REFERENCES public.super_admins(id) ON UPDATE CASCADE ON DELETE RESTRICT,
 ADD COLUMN student_confirmed_by_admin_id uuid REFERENCES public.super_admins(id) ON UPDATE CASCADE ON DELETE RESTRICT,
 ADD COLUMN student_confirmed_at timestamptz,
 ADD COLUMN cancelled_at timestamptz,
 ADD COLUMN cancellation_reason varchar(2000),
 ADD COLUMN supersedes_request_id uuid REFERENCES public.coop_project_advisor_requests(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE public.coop_project_advisor_requests DROP CONSTRAINT project_advisor_request_state_check, DROP CONSTRAINT project_advisor_request_time_check;
DROP INDEX public.project_advisor_one_current_per_student;
CREATE UNIQUE INDEX week5_one_active_assignment ON public.coop_project_advisor_requests(student_id,assignment_type) WHERE status IN ('pending','confirmed');
CREATE UNIQUE INDEX week5_one_successor ON public.coop_project_advisor_requests(supersedes_request_id);
CREATE INDEX week5_teacher_assignment_lookup ON public.coop_project_advisor_requests(requested_advisor_teacher_id,assignment_type,academic_period_id,status);
CREATE INDEX students_supervisor_teacher_id ON public.students(supervisor_teacher_id);
CREATE TABLE public.coop_chairman_assignments (
 id uuid PRIMARY KEY,
 teacher_id uuid NOT NULL REFERENCES public.teachers(id) ON UPDATE CASCADE ON DELETE RESTRICT, academic_period_id uuid NOT NULL REFERENCES public.coop_academic_periods(id) ON UPDATE CASCADE ON DELETE RESTRICT,
 department varchar(255) NOT NULL, program varchar(3) NOT NULL REFERENCES public.coop_prerequisite_catalog_programs(program) ON UPDATE CASCADE ON DELETE RESTRICT,
 status varchar(16) NOT NULL DEFAULT 'active', version integer NOT NULL DEFAULT 1,
 assigned_by_teacher_id uuid REFERENCES public.teachers(id) ON UPDATE CASCADE ON DELETE RESTRICT, assigned_by_admin_id uuid REFERENCES public.super_admins(id) ON UPDATE CASCADE ON DELETE RESTRICT,
 cancelled_at timestamptz, cancellation_reason varchar(2000), created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX coop_chairman_one_active_scope ON public.coop_chairman_assignments(department,program,academic_period_id) WHERE status='active';
CREATE INDEX coop_chairman_assignments_teacher_id_status ON public.coop_chairman_assignments(teacher_id,status);
CREATE TABLE public.coop_advising_history (
 id uuid PRIMARY KEY, student_id uuid REFERENCES public.students(id) ON UPDATE CASCADE ON DELETE RESTRICT, request_id uuid REFERENCES public.coop_project_advisor_requests(id) ON UPDATE CASCADE ON DELETE RESTRICT, chairman_assignment_id uuid REFERENCES public.coop_chairman_assignments(id) ON UPDATE CASCADE ON DELETE RESTRICT,
 actor_student_id uuid REFERENCES public.students(id) ON UPDATE CASCADE ON DELETE RESTRICT, actor_teacher_id uuid REFERENCES public.teachers(id) ON UPDATE CASCADE ON DELETE RESTRICT, actor_admin_id uuid REFERENCES public.super_admins(id) ON UPDATE CASCADE ON DELETE RESTRICT,
 action varchar(40) NOT NULL, reason varchar(2000), snapshot jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX coop_advising_history_student_id_created_at_id ON public.coop_advising_history(student_id,created_at,id);
CREATE INDEX coop_advising_history_request_id_created_at_id ON public.coop_advising_history(request_id,created_at,id);
CREATE INDEX coop_advising_history_chairman_assignment_id_created_at_id ON public.coop_advising_history(chairman_assignment_id,created_at,id);
ALTER TABLE public.coop_project_advisor_requests ADD CONSTRAINT project_advisor_request_state_check CHECK (status IN ('pending','confirmed','rejected','superseded','cancelled') AND
      ((status='pending' AND confirmed_at IS NULL AND rejected_at IS NULL AND superseded_at IS NULL AND cancelled_at IS NULL) OR
       (status='confirmed' AND confirmed_at IS NOT NULL AND rejected_at IS NULL AND superseded_at IS NULL AND cancelled_at IS NULL) OR
       (status='rejected' AND confirmed_at IS NULL AND rejected_at IS NOT NULL AND superseded_at IS NULL AND cancelled_at IS NULL) OR
       (status='superseded' AND superseded_at IS NOT NULL AND cancelled_at IS NULL) OR
       (status='cancelled' AND cancelled_at IS NOT NULL AND superseded_at IS NULL AND cancellation_reason IS NOT NULL AND length(btrim(cancellation_reason))>0)) AND
      ((rejected_at IS NULL AND rejection_reason IS NULL) OR (rejected_at IS NOT NULL AND confirmed_at IS NULL AND rejection_reason IS NOT NULL AND length(btrim(rejection_reason))>0)));
ALTER TABLE public.coop_project_advisor_requests ADD CONSTRAINT project_advisor_request_time_check CHECK ((confirmed_at IS NULL OR confirmed_at>=requested_at) AND (rejected_at IS NULL OR rejected_at>=requested_at) AND
      (superseded_at IS NULL OR superseded_at>=GREATEST(requested_at,confirmed_at,rejected_at)) AND
      (cancelled_at IS NULL OR cancelled_at>=GREATEST(requested_at,confirmed_at)) AND
      (student_confirmed_at IS NULL OR (confirmed_at IS NOT NULL AND student_confirmed_at>=confirmed_at)));
ALTER TABLE public.coop_project_advisor_requests ADD CONSTRAINT week5_request_kind_version CHECK (assignment_type IN ('project_advisor','supervisor') AND version>=1 AND (program IS NULL OR program IN ('IT','INE')) AND (supersedes_request_id IS NULL OR supersedes_request_id<>id));
ALTER TABLE public.coop_project_advisor_requests ADD CONSTRAINT week5_request_actor CHECK ((origin='legacy' AND num_nonnulls(actor_student_id,actor_teacher_id,actor_admin_id)=0) OR
      (origin='student' AND actor_student_id IS NOT NULL AND actor_student_id=student_id AND num_nonnulls(actor_student_id,actor_teacher_id,actor_admin_id)=1) OR
      (origin IN ('teacher','head','chairman') AND actor_teacher_id IS NOT NULL AND num_nonnulls(actor_student_id,actor_teacher_id,actor_admin_id)=1) OR
      (origin='admin' AND actor_admin_id IS NOT NULL AND num_nonnulls(actor_student_id,actor_teacher_id,actor_admin_id)=1));
ALTER TABLE public.coop_project_advisor_requests ADD CONSTRAINT week5_request_confirmation_actor CHECK (num_nonnulls(confirmed_by_teacher_id,confirmed_by_admin_id)<=1 AND (confirmed_by_teacher_id IS NULL OR confirmed_by_teacher_id=requested_advisor_teacher_id) AND
      ((confirmed_at IS NULL AND confirmed_by_teacher_id IS NULL AND confirmed_by_admin_id IS NULL) OR
       (confirmed_at IS NOT NULL AND (num_nonnulls(confirmed_by_teacher_id,confirmed_by_admin_id)=1 OR origin='legacy'))) AND
      (student_confirmed_by_admin_id IS NULL OR student_confirmed_at IS NOT NULL) AND (student_confirmed_at IS NULL OR assignment_type='project_advisor'));
ALTER TABLE public.coop_chairman_assignments ADD CONSTRAINT week5_chairman_scope CHECK (length(btrim(department))>0 AND department=btrim(department) AND program IN ('IT','INE') AND version>=1 AND num_nonnulls(assigned_by_teacher_id,assigned_by_admin_id)=1);
ALTER TABLE public.coop_chairman_assignments ADD CONSTRAINT week5_chairman_state CHECK ((status='active' AND cancelled_at IS NULL AND cancellation_reason IS NULL) OR (status='cancelled' AND cancelled_at IS NOT NULL AND cancelled_at>=created_at AND cancellation_reason IS NOT NULL AND length(btrim(cancellation_reason))>0));
ALTER TABLE public.coop_advising_history ADD CONSTRAINT week5_history_actor CHECK (num_nonnulls(actor_student_id,actor_teacher_id,actor_admin_id)=1);
ALTER TABLE public.coop_advising_history ADD CONSTRAINT week5_history_resource CHECK (num_nonnulls(request_id,chairman_assignment_id)<=1 AND (student_id IS NOT NULL OR chairman_assignment_id IS NOT NULL) AND jsonb_typeof(snapshot)='object' AND length(btrim(action))>0);
CREATE OR REPLACE FUNCTION public.week5_chairman_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF OLD.status<>'active' OR NEW.status<>'cancelled' OR NEW.version<>OLD.version+1 OR
      (NEW.id,NEW.teacher_id,NEW.academic_period_id,NEW.department,NEW.program,NEW.assigned_by_teacher_id,NEW.assigned_by_admin_id,NEW.created_at)
      IS DISTINCT FROM (OLD.id,OLD.teacher_id,OLD.academic_period_id,OLD.department,OLD.program,OLD.assigned_by_teacher_id,OLD.assigned_by_admin_id,OLD.created_at)
      THEN RAISE EXCEPTION 'Preserve Chairman assignment history; create a new assignment' USING ERRCODE='23514'; END IF; RETURN NEW;
    END; $$;
CREATE OR REPLACE FUNCTION public.week5_advising_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Week 5 assignment history is append-only'; END; $$;
CREATE OR REPLACE FUNCTION public.week5_advising_request_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF (NEW.id,NEW.student_id,NEW.requested_advisor_teacher_id,NEW.assignment_type,NEW.academic_period_id,NEW.program,NEW.origin,NEW.actor_student_id,NEW.actor_teacher_id,NEW.actor_admin_id,NEW.requested_at,NEW.created_at,NEW.supersedes_request_id)
        IS DISTINCT FROM (OLD.id,OLD.student_id,OLD.requested_advisor_teacher_id,OLD.assignment_type,OLD.academic_period_id,OLD.program,OLD.origin,OLD.actor_student_id,OLD.actor_teacher_id,OLD.actor_admin_id,OLD.requested_at,OLD.created_at,OLD.supersedes_request_id)
        OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'Use a new revision for a different assignment' USING ERRCODE='23514'; END IF;
      IF OLD.status IN ('cancelled','rejected','superseded') OR (OLD.status='confirmed' AND NEW.status NOT IN ('confirmed','cancelled','superseded'))
        THEN RAISE EXCEPTION 'Invalid assignment transition' USING ERRCODE='23514'; END IF;
      IF OLD.confirmed_at IS NOT NULL AND (NEW.confirmed_at,NEW.confirmed_by_teacher_id,NEW.confirmed_by_admin_id) IS DISTINCT FROM (OLD.confirmed_at,OLD.confirmed_by_teacher_id,OLD.confirmed_by_admin_id)
        THEN RAISE EXCEPTION 'Confirmation evidence must be preserved' USING ERRCODE='23514'; END IF;
      IF OLD.student_confirmed_at IS NOT NULL AND (NEW.student_confirmed_at,NEW.student_confirmed_by_admin_id) IS DISTINCT FROM (OLD.student_confirmed_at,OLD.student_confirmed_by_admin_id)
        THEN RAISE EXCEPTION 'Student confirmation evidence must be preserved' USING ERRCODE='23514'; END IF;
      RETURN NEW;
    END; $$;
CREATE TRIGGER week5_chairman_transition BEFORE UPDATE ON public.coop_chairman_assignments FOR EACH ROW EXECUTE FUNCTION public.week5_chairman_guard();
CREATE TRIGGER week5_history_immutable BEFORE UPDATE OR DELETE ON public.coop_advising_history FOR EACH ROW EXECUTE FUNCTION public.week5_advising_history_guard();
CREATE TRIGGER week5_history_no_truncate BEFORE TRUNCATE ON public.coop_advising_history FOR EACH STATEMENT EXECUTE FUNCTION public.week5_advising_history_guard();
CREATE TRIGGER week5_request_transition BEFORE UPDATE ON public.coop_project_advisor_requests FOR EACH ROW EXECUTE FUNCTION public.week5_advising_request_guard();
ALTER TABLE public.super_admins DROP CONSTRAINT super_admin_permissions_check;
ALTER TABLE public.super_admins ADD CONSTRAINT super_admin_permissions_check CHECK (jsonb_typeof(permissions) = 'array' AND permissions <@ '["week5.read","week5.requests.manage","week5.confirmations.manage","week5.assignments.manage","week5.chairmen.manage","week5.delete","student-consent-documents.read","coop-prerequisite-catalog.IT.manage","coop-prerequisite-catalog.INE.manage","companies.read","companies.manage","job-postings.review","companies.delete","job-postings.delete","job-postings.withdraw","coop-search.read","topic-exams.manage","overview.read","accounts.read","accounts.write","accounts.status","permissions.write","settings.write","audit.read"]'::jsonb AND session_version >= 0 AND email = lower(btrim(email)));
-- The permission allowlist is extended, but no account permissions are granted.
COMMIT;
