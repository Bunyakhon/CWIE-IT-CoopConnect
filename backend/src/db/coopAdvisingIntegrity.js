// Shared by explicit model initialization and the Week 5 forward SQL proposal.
const checks = {
  students: {
    week5_project_supervisor_pair: "track <> 'co_op' OR coop_advisor_teacher_id IS NOT DISTINCT FROM supervisor_teacher_id",
  },
  coop_project_advisor_requests: {
    project_advisor_request_state_check: `status IN ('pending','confirmed','rejected','superseded','cancelled') AND
      ((status='pending' AND confirmed_at IS NULL AND rejected_at IS NULL AND superseded_at IS NULL AND cancelled_at IS NULL) OR
       (status='confirmed' AND confirmed_at IS NOT NULL AND rejected_at IS NULL AND superseded_at IS NULL AND cancelled_at IS NULL) OR
       (status='rejected' AND confirmed_at IS NULL AND rejected_at IS NOT NULL AND superseded_at IS NULL AND cancelled_at IS NULL) OR
       (status='superseded' AND superseded_at IS NOT NULL AND cancelled_at IS NULL) OR
       (status='cancelled' AND cancelled_at IS NOT NULL AND superseded_at IS NULL AND cancellation_reason IS NOT NULL AND length(btrim(cancellation_reason))>0)) AND
      ((rejected_at IS NULL AND rejection_reason IS NULL) OR (rejected_at IS NOT NULL AND confirmed_at IS NULL AND rejection_reason IS NOT NULL AND length(btrim(rejection_reason))>0))`,
    project_advisor_request_time_check: `(confirmed_at IS NULL OR confirmed_at>=requested_at) AND (rejected_at IS NULL OR rejected_at>=requested_at) AND
      (superseded_at IS NULL OR superseded_at>=GREATEST(requested_at,confirmed_at,rejected_at)) AND
      (cancelled_at IS NULL OR cancelled_at>=GREATEST(requested_at,confirmed_at)) AND
      (student_confirmed_at IS NULL OR (confirmed_at IS NOT NULL AND student_confirmed_at>=confirmed_at))`,
    week5_request_kind_version: "assignment_type IN ('project_advisor','supervisor') AND version>=1 AND (program IS NULL OR program IN ('IT','INE')) AND (supersedes_request_id IS NULL OR supersedes_request_id<>id)",
    week5_replacement_teacher: "replacement_teacher_id IS NULL OR (assignment_type='project_advisor' AND replacement_teacher_id<>requested_advisor_teacher_id AND origin IN ('head','chairman','admin'))",
    week5_request_actor: `(origin='legacy' AND num_nonnulls(actor_student_id,actor_teacher_id,actor_admin_id)=0) OR
      (origin='student' AND actor_student_id IS NOT NULL AND actor_student_id=student_id AND num_nonnulls(actor_student_id,actor_teacher_id,actor_admin_id)=1) OR
      (origin IN ('teacher','head','chairman') AND actor_teacher_id IS NOT NULL AND num_nonnulls(actor_student_id,actor_teacher_id,actor_admin_id)=1) OR
      (origin='admin' AND actor_admin_id IS NOT NULL AND num_nonnulls(actor_student_id,actor_teacher_id,actor_admin_id)=1)`,
    week5_request_confirmation_actor: `num_nonnulls(confirmed_by_teacher_id,confirmed_by_admin_id)<=1 AND (confirmed_by_teacher_id IS NULL OR confirmed_by_teacher_id=requested_advisor_teacher_id) AND
      ((confirmed_at IS NULL AND confirmed_by_teacher_id IS NULL AND confirmed_by_admin_id IS NULL) OR
       (confirmed_at IS NOT NULL AND (num_nonnulls(confirmed_by_teacher_id,confirmed_by_admin_id)=1 OR origin='legacy'))) AND
      (student_confirmed_by_admin_id IS NULL OR student_confirmed_at IS NOT NULL) AND (student_confirmed_at IS NULL OR assignment_type='project_advisor')`,
  },
  coop_chairman_assignments: {
    week5_chairman_scope: "length(btrim(department))>0 AND department=btrim(department) AND program IN ('IT','INE') AND version>=1 AND num_nonnulls(assigned_by_teacher_id,assigned_by_admin_id)=1",
    week5_chairman_state: "(status='active' AND cancelled_at IS NULL AND cancellation_reason IS NULL) OR (status='cancelled' AND cancelled_at IS NOT NULL AND cancelled_at>=created_at AND cancellation_reason IS NOT NULL AND length(btrim(cancellation_reason))>0)",
  },
  coop_advising_history: {
    week5_history_actor: 'num_nonnulls(actor_student_id,actor_teacher_id,actor_admin_id)=1',
    week5_history_resource: "num_nonnulls(request_id,chairman_assignment_id)<=1 AND (student_id IS NOT NULL OR chairman_assignment_id IS NOT NULL) AND jsonb_typeof(snapshot)='object' AND length(btrim(action))>0",
  },
};
const functions = [
  { name: 'week5_chairman_guard', definition: `CREATE OR REPLACE FUNCTION public.week5_chairman_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF OLD.status<>'active' OR NEW.status<>'cancelled' OR NEW.version<>OLD.version+1 OR
      (NEW.id,NEW.teacher_id,NEW.academic_period_id,NEW.department,NEW.program,NEW.assigned_by_teacher_id,NEW.assigned_by_admin_id,NEW.created_at)
      IS DISTINCT FROM (OLD.id,OLD.teacher_id,OLD.academic_period_id,OLD.department,OLD.program,OLD.assigned_by_teacher_id,OLD.assigned_by_admin_id,OLD.created_at)
      THEN RAISE EXCEPTION 'Preserve Chairman assignment history; create a new assignment' USING ERRCODE='23514'; END IF; RETURN NEW;
    END; $$` },
  { name: 'week5_advising_history_guard', definition: `CREATE OR REPLACE FUNCTION public.week5_advising_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Week 5 assignment history is append-only'; END; $$` },
  { name: 'week5_advising_request_guard', definition: `CREATE OR REPLACE FUNCTION public.week5_advising_request_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
    END; $$` },
];
const triggers = [
  { table_name: 'coop_chairman_assignments', name: 'week5_chairman_transition', definition: 'CREATE TRIGGER week5_chairman_transition BEFORE UPDATE ON public.coop_chairman_assignments FOR EACH ROW EXECUTE FUNCTION public.week5_chairman_guard()' },
  { table_name: 'coop_advising_history', name: 'week5_history_immutable', definition: 'CREATE TRIGGER week5_history_immutable BEFORE UPDATE OR DELETE ON public.coop_advising_history FOR EACH ROW EXECUTE FUNCTION public.week5_advising_history_guard()' },
  { table_name: 'coop_advising_history', name: 'week5_history_no_truncate', definition: 'CREATE TRIGGER week5_history_no_truncate BEFORE TRUNCATE ON public.coop_advising_history FOR EACH STATEMENT EXECUTE FUNCTION public.week5_advising_history_guard()' },
  { table_name: 'coop_project_advisor_requests', name: 'week5_request_transition', definition: 'CREATE TRIGGER week5_request_transition BEFORE UPDATE ON public.coop_project_advisor_requests FOR EACH ROW EXECUTE FUNCTION public.week5_advising_request_guard()' },
];
module.exports = { constraints: Object.entries(checks).flatMap(([table_name, values]) => Object.entries(values).map(([name, expression]) => ({ table_name, name, type: 'c', definition: `CHECK (${expression})` }))), functions, triggers };
