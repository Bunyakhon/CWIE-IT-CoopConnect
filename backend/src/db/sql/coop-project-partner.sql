-- User-owned, one-time storage activation. Stop all old writers before applying;
-- start only coordinated backend instances. No account, grant, expense, or evidence seeding.
-- From the repo root (shell redirection syntax may vary):
-- docker compose exec -T postgres psql -X -U postgres -d cwie_system -v environment=development -v confirm=cwie_system -f - < backend/src/db/sql/coop-project-partner.sql
-- Do not reapply on a fresh schema built from the partner models/registry.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
SELECT set_config('cwie.confirm', :'confirm', true), set_config('cwie.environment', :'environment', true);
DO $target$
BEGIN
  IF current_database() <> 'cwie_system' OR current_setting('cwie.confirm') <> 'cwie_system'
    OR current_setting('cwie.environment') <> 'development'
    OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
    OR current_schema() <> 'public' OR pg_is_in_recovery() OR inet_server_addr() IS NOT NULL THEN
    RAISE EXCEPTION 'Project Partner activation target refused';
  END IF;
END $target$;
LOCK TABLE public.students, public.coop_requests, public.coop_projects, public.companies IN ACCESS EXCLUSIVE MODE;
DO $preflight$
BEGIN
  IF to_regclass('public.coop_project_memberships') IS NOT NULL
    OR to_regclass('public.coop_project_partner_invitations') IS NOT NULL
    OR to_regclass('public.coop_project_partner_events') IS NOT NULL
    OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.coop_projects'::regclass
      AND attname = 'version' AND attnum > 0 AND NOT attisdropped) THEN
    RAISE EXCEPTION 'Project Partner markers already present; review rather than reapply';
  END IF;
  IF (SELECT count(*) FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    WHERE c.relnamespace = 'public'::regnamespace AND NOT a.attisdropped AND a.atttypid = 'uuid'::regtype
    AND (c.relname, a.attname) IN (('students','id'),('students','coop_advisor_teacher_id'),('students','supervisor_teacher_id'),
      ('coop_requests','id'),('coop_requests','student_id'),('coop_requests','company_id'),('coop_requests','academic_period_id'),
      ('coop_projects','id'),('coop_projects','student_id'),('companies','id'))) <> 10
    OR NOT EXISTS (SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attname = 'student_id'
      WHERE i.indrelid = 'public.coop_projects'::regclass AND i.indisunique AND i.indisvalid AND i.indnkeyatts = 1
        AND i.indkey[0] = a.attnum AND i.indpred IS NULL AND i.indexprs IS NULL) THEN
    RAISE EXCEPTION 'Unexpected existing project, assignment, or placement contract';
  END IF;
END $preflight$;

ALTER TABLE public.coop_projects ADD COLUMN version integer NOT NULL DEFAULT 1;

CREATE TABLE public.coop_project_partner_invitations (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES public.coop_projects(id) ON DELETE RESTRICT,
  inviter_id uuid NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  invitee_id uuid NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  inviter_request_id uuid NOT NULL REFERENCES public.coop_requests(id) ON DELETE RESTRICT,
  invitee_request_id uuid NOT NULL REFERENCES public.coop_requests(id) ON DELETE RESTRICT,
  pair_low uuid NOT NULL,
  pair_high uuid NOT NULL,
  status text NOT NULL,
  version integer NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX partner_pending_project_invitee ON public.coop_project_partner_invitations (project_id, invitee_id) WHERE status = 'pending';
CREATE UNIQUE INDEX partner_pending_unordered_pair ON public.coop_project_partner_invitations (pair_low, pair_high) WHERE status = 'pending';
CREATE INDEX partner_incoming ON public.coop_project_partner_invitations (invitee_id, created_at, id);
CREATE INDEX partner_outgoing ON public.coop_project_partner_invitations (inviter_id, created_at, id);

CREATE TABLE public.coop_project_memberships (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES public.coop_projects(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  source_invite_id uuid UNIQUE REFERENCES public.coop_project_partner_invitations(id) ON DELETE RESTRICT,
  slot integer NOT NULL,
  state text NOT NULL,
  joined_at timestamptz NOT NULL,
  ended_at timestamptz
);
CREATE UNIQUE INDEX partner_active_slot ON public.coop_project_memberships (project_id, slot) WHERE state = 'active';
CREATE UNIQUE INDEX partner_active_project_student ON public.coop_project_memberships (project_id, student_id) WHERE state = 'active';
CREATE UNIQUE INDEX partner_active_student ON public.coop_project_memberships (student_id) WHERE state = 'active';

CREATE TABLE public.coop_project_partner_events (
  id uuid PRIMARY KEY,
  invitation_id uuid NOT NULL REFERENCES public.coop_project_partner_invitations(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  actor_role text NOT NULL,
  action text NOT NULL,
  invitation_version integer NOT NULL,
  evidence jsonb NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX partner_event_invitation_version ON public.coop_project_partner_events (invitation_id, invitation_version);

-- Partner integrity definitions mirror backend/src/db/coopProjectPartnerIntegrity.js.
/* REGISTRY_BEGIN */
ALTER TABLE public.coop_projects ADD CONSTRAINT partner_project_version CHECK (version > 0);

ALTER TABLE public.coop_project_partner_invitations ADD CONSTRAINT partner_invitation_state CHECK (inviter_id <> invitee_id AND pair_low = least(inviter_id, invitee_id) AND pair_high = greatest(inviter_id, invitee_id) AND ((status = 'pending' AND version = 1) OR (status IN ('accepted','rejected','cancelled') AND version = 2)) AND updated_at >= created_at);

ALTER TABLE public.coop_project_memberships ADD CONSTRAINT partner_membership_state CHECK (((slot = 1 AND source_invite_id IS NULL AND state = 'active') OR (slot = 2 AND source_invite_id IS NOT NULL)) AND ((state = 'active' AND ended_at IS NULL) OR (state = 'ended' AND ended_at >= joined_at AND ended_at IS NOT NULL)));

ALTER TABLE public.coop_project_partner_events ADD CONSTRAINT partner_event_state CHECK (actor_role = 'student' AND ((action = 'invite' AND invitation_version = 1) OR (action IN ('accept','reject','cancel') AND invitation_version = 2)));

CREATE FUNCTION public.partner_invitation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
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
END;
$$;
CREATE TRIGGER partner_invitation_guard BEFORE INSERT OR UPDATE OR DELETE ON public.coop_project_partner_invitations FOR EACH ROW EXECUTE FUNCTION public.partner_invitation_guard();

CREATE FUNCTION public.partner_membership_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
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
END;
$$;
CREATE TRIGGER partner_membership_guard BEFORE INSERT OR UPDATE OR DELETE ON public.coop_project_memberships FOR EACH ROW EXECUTE FUNCTION public.partner_membership_guard();

CREATE FUNCTION public.partner_event_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Partner history is immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER partner_event_immutable BEFORE UPDATE OR DELETE ON public.coop_project_partner_events FOR EACH ROW EXECUTE FUNCTION public.partner_event_immutable();

CREATE FUNCTION public.partner_assignment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.coop_advisor_teacher_id, NEW.supervisor_teacher_id) IS DISTINCT FROM (OLD.coop_advisor_teacher_id, OLD.supervisor_teacher_id)
    AND EXISTS (SELECT 1 FROM public.coop_project_memberships own
      JOIN public.coop_project_memberships peer ON peer.project_id = own.project_id AND peer.student_id <> own.student_id AND peer.state = 'active'
      WHERE own.student_id = OLD.id AND own.state = 'active')
  THEN RAISE EXCEPTION 'Partner assignment requires an approved joint workflow' USING ERRCODE = '23514', CONSTRAINT = 'partner_assignment_guard'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER partner_assignment_guard BEFORE UPDATE ON public.students FOR EACH ROW EXECUTE FUNCTION public.partner_assignment_guard();

CREATE FUNCTION public.partner_topic_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.topic, NEW.student_id, NEW.id) IS DISTINCT FROM (OLD.topic, OLD.student_id, OLD.id) THEN
    IF EXISTS (SELECT 1 FROM public.coop_project_memberships m WHERE m.project_id = OLD.id AND m.slot = 2 AND m.state = 'active')
    THEN RAISE EXCEPTION 'Shared topic editing is not authorized' USING ERRCODE = '23514', CONSTRAINT = 'partner_topic_guard'; END IF;
    NEW.version := OLD.version + 1;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER partner_topic_guard BEFORE UPDATE ON public.coop_projects FOR EACH ROW EXECUTE FUNCTION public.partner_topic_guard();

CREATE FUNCTION public.partner_placement_serialization() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior_student uuid; next_student uuid;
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
END;
$$;
CREATE TRIGGER partner_placement_serialization BEFORE INSERT OR UPDATE OR DELETE ON public.coop_requests FOR EACH ROW EXECUTE FUNCTION public.partner_placement_serialization();
/* REGISTRY_END */

DO $postflight$
BEGIN
  IF EXISTS (SELECT 1 FROM public.coop_projects WHERE version <> 1)
    OR EXISTS (SELECT 1 FROM public.coop_project_memberships)
    OR EXISTS (SELECT 1 FROM public.coop_project_partner_invitations)
    OR EXISTS (SELECT 1 FROM public.coop_project_partner_events)
    OR (SELECT count(*) FROM pg_trigger WHERE tgname IN ('partner_membership_guard','partner_invitation_guard',
      'partner_event_immutable','partner_assignment_guard','partner_topic_guard','partner_placement_serialization') AND tgenabled = 'O') <> 6 THEN
    RAISE EXCEPTION 'Project Partner storage postflight failed';
  END IF;
END $postflight$;
COMMIT;
-- Existing P.2A/P.2C, CO-09, Final, or Supervision schema is not provisioned here.
-- The partner service still requires verified integration/NOT_SUBMITTED evidence;
-- absence/UNKNOWN does not enable invitations or acceptance. This SQL creates no expiry column or TTL.
