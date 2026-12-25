// Partner state constraints for explicit fresh initialization and forward SQL parity.
const check = (table_name, name, expression) => ({ table_name, name, type: 'c', definition: `CHECK (${expression})` });
const invitation = 'coop_project_partner_invitations';
const membership = 'coop_project_memberships';
const event = 'coop_project_partner_events';
const constraints = [
  check('coop_projects', 'partner_project_version', 'version > 0'),
  check(invitation, 'partner_invitation_state', "inviter_id <> invitee_id AND pair_low = least(inviter_id, invitee_id) AND pair_high = greatest(inviter_id, invitee_id) AND ((status = 'pending' AND version = 1) OR (status IN ('accepted','rejected','cancelled') AND version = 2)) AND updated_at >= created_at"),
  check(membership, 'partner_membership_state', "((slot = 1 AND source_invite_id IS NULL AND state = 'active') OR (slot = 2 AND source_invite_id IS NOT NULL)) AND ((state = 'active' AND ended_at IS NULL) OR (state = 'ended' AND ended_at >= joined_at AND ended_at IS NOT NULL))"),
  check(event, 'partner_event_state', "actor_role = 'student' AND ((action = 'invite' AND invitation_version = 1) OR (action IN ('accept','reject','cancel') AND invitation_version = 2))"),
];
const functions = [];
const triggers = [];
function guard(table_name, name, operations, body) {
  functions.push({ name, definition: `CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $$
${body}
$$` });
  triggers.push({ table_name, name, definition: `CREATE TRIGGER ${name} BEFORE ${operations} ON public.${table_name} FOR EACH ROW EXECUTE FUNCTION public.${name}()` });
}

guard(invitation, 'partner_invitation_guard', 'INSERT OR UPDATE OR DELETE', `BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'pending' AND NEW.version = 1 AND EXISTS (
      SELECT 1 FROM public.coop_projects p WHERE p.id = NEW.project_id AND p.student_id = NEW.inviter_id
    ) THEN RETURN NEW; END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'pending' AND NEW.status IN ('accepted','rejected','cancelled') AND NEW.version = OLD.version + 1
      AND (to_jsonb(NEW) - ARRAY['status','version','updated_at']) = (to_jsonb(OLD) - ARRAY['status','version','updated_at'])
      THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Invalid partner invitation transition' USING ERRCODE = '23514';
END;`);

guard(membership, 'partner_membership_guard', 'INSERT OR UPDATE OR DELETE', `BEGIN
  IF TG_OP = 'INSERT' AND NEW.state = 'active' THEN
    IF NEW.slot = 1 AND EXISTS (
      SELECT 1 FROM public.coop_projects p WHERE p.id = NEW.project_id AND p.student_id = NEW.student_id
    ) THEN RETURN NEW; END IF;
    IF NEW.slot = 2 AND EXISTS (
      SELECT 1 FROM public.coop_project_partner_invitations i
      JOIN public.coop_project_memberships o ON o.project_id = i.project_id AND o.student_id = i.inviter_id
        AND o.slot = 1 AND o.state = 'active'
      JOIN public.students a ON a.id = i.inviter_id JOIN public.students b ON b.id = i.invitee_id
      WHERE i.id = NEW.source_invite_id AND i.project_id = NEW.project_id AND i.invitee_id = NEW.student_id AND i.status = 'accepted'
        AND a.coop_advisor_teacher_id = a.supervisor_teacher_id AND a.coop_advisor_teacher_id = b.coop_advisor_teacher_id
        AND b.coop_advisor_teacher_id = b.supervisor_teacher_id
        AND NOT EXISTS (SELECT 1 FROM public.coop_projects p WHERE p.student_id = NEW.student_id)
    ) THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Invalid partner membership transition' USING ERRCODE = '23514';
END;`);

guard(event, 'partner_event_immutable', 'UPDATE OR DELETE', `BEGIN
  RAISE EXCEPTION 'Partner history is immutable' USING ERRCODE = '23514';
END;`);

guard('students', 'partner_assignment_guard', 'UPDATE', `BEGIN
  IF (NEW.coop_advisor_teacher_id, NEW.supervisor_teacher_id) IS DISTINCT FROM (OLD.coop_advisor_teacher_id, OLD.supervisor_teacher_id)
    AND EXISTS (SELECT 1 FROM public.coop_project_memberships own
      JOIN public.coop_project_memberships peer ON peer.project_id = own.project_id AND peer.student_id <> own.student_id AND peer.state = 'active'
      WHERE own.student_id = OLD.id AND own.state = 'active')
  THEN RAISE EXCEPTION 'Partner assignment requires an approved joint workflow' USING ERRCODE = '23514', CONSTRAINT = 'partner_assignment_guard'; END IF;
  RETURN NEW;
END;`);

guard('coop_projects', 'partner_topic_guard', 'UPDATE', `BEGIN
  IF (NEW.topic, NEW.student_id, NEW.id) IS DISTINCT FROM (OLD.topic, OLD.student_id, OLD.id) THEN
    IF EXISTS (SELECT 1 FROM public.coop_project_memberships m WHERE m.project_id = OLD.id AND m.slot = 2 AND m.state = 'active')
    THEN RAISE EXCEPTION 'Shared topic editing is not authorized' USING ERRCODE = '23514', CONSTRAINT = 'partner_topic_guard'; END IF;
    NEW.version := OLD.version + 1;
  END IF;
  RETURN NEW;
END;`);

// Some existing placement writers lock requests before Student (or only lock
// requests). Do not wait in the inverse order: fail on contention so the writer
// can recover normally, without forbidding authorized placement changes.
guard('coop_requests', 'partner_placement_serialization', 'INSERT OR UPDATE OR DELETE', `DECLARE prior_student uuid; next_student uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.student_id, NEW.status, NEW.company_id, NEW.academic_period_id) IS NOT DISTINCT FROM
       (OLD.student_id, OLD.status, OLD.company_id, OLD.academic_period_id) THEN RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    IF OLD.status IN ('approved','document_issued','in_progress') THEN prior_student := OLD.student_id; END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NEW.status IN ('approved','document_issued','in_progress') THEN next_student := NEW.student_id; END IF;
  END IF;
  IF prior_student IS NOT NULL OR next_student IS NOT NULL THEN
    PERFORM id FROM public.students WHERE id IN (prior_student, next_student) ORDER BY id FOR UPDATE NOWAIT;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;`);

module.exports = { constraints, functions, triggers };
