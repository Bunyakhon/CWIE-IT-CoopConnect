-- User-owned activation only. No account/grant/data reset; keep all existing history.
\set ON_ERROR_STOP on
SELECT set_config('cwie.confirm', :'confirm', false);
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
DO $guard$
BEGIN
  IF current_database() <> 'cwie_system' OR current_setting('cwie.confirm') <> 'cwie_system'
    OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
    OR current_schema() <> 'public' OR pg_is_in_recovery() OR inet_server_addr() IS NOT NULL
  THEN RAISE EXCEPTION 'Staff workspace activation target refused'; END IF;
END $guard$;
SELECT pg_advisory_xact_lock(624061016);
LOCK TABLE public.coop_documents, public.coop_document_revisions, public.company_responses,
  public.company_response_history, public.coop_request_reviews IN ACCESS EXCLUSIVE MODE;
DO $preflight$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.coop_documents'::regclass
    AND attname='created_by_admin' AND NOT attisdropped)
  THEN RAISE EXCEPTION 'Actor expansion already present; review existing schema before retry'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.coop_request_reviews'::regclass AND conname='coop_reviews_actor_check' AND contype='c' AND pg_get_constraintdef(oid)='CHECK (((((actor_role)::text = ''student''::text) AND (student_id IS NOT NULL) AND (teacher_id IS NULL) AND (department_staff_id IS NULL)) OR (((actor_role)::text = ''department_staff''::text) AND (department_staff_id IS NOT NULL) AND (teacher_id IS NULL) AND (student_id IS NULL)) OR (((actor_role)::text = ANY (ARRAY[(''teacher''::character varying)::text, (''department_head''::character varying)::text])) AND (teacher_id IS NOT NULL) AND (department_staff_id IS NULL) AND (student_id IS NULL))))') THEN RAISE EXCEPTION 'Unexpected existing review contract'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.coop_request_reviews'::regclass AND conname='coop_reviews_transition_check' AND contype='c' AND pg_get_constraintdef(oid)='CHECK (((((actor_role)::text = ''student''::text) AND ((decision)::text = ''submit''::text) AND ((from_status)::text = ''new''::text) AND ((to_status)::text = ''advisor_review''::text)) OR (((actor_role)::text = ANY (ARRAY[(''student''::character varying)::text, (''department_staff''::character varying)::text])) AND ((decision)::text = ''cancel''::text) AND ((from_status)::text = ANY (ARRAY[(''submitted''::character varying)::text, (''advisor_review''::character varying)::text, (''staff_review''::character varying)::text, (''department_head_review''::character varying)::text])) AND ((to_status)::text = ''cancelled''::text)) OR (((actor_role)::text = ''teacher''::text) AND ((from_status)::text = ANY (ARRAY[(''submitted''::character varying)::text, (''advisor_review''::character varying)::text])) AND ((((decision)::text = ''approve''::text) AND ((to_status)::text = ''department_head_review''::text)) OR (((decision)::text = ''reject''::text) AND ((to_status)::text = ''rejected''::text)))) OR (((actor_role)::text = ''department_head''::text) AND ((from_status)::text = ''department_head_review''::text) AND ((((decision)::text = ''approve''::text) AND ((to_status)::text = ''approved''::text)) OR (((decision)::text = ''reject''::text) AND ((to_status)::text = ''rejected''::text)))))) NOT VALID') THEN RAISE EXCEPTION 'Unexpected existing review contract'; END IF;
  IF (SELECT count(*) FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
    WHERE c.relnamespace='public'::regnamespace AND NOT a.attisdropped AND a.atttypid='uuid'::regtype AND a.attnotnull
    AND (c.relname,a.attname::text) IN (('coop_documents','created_by'),('coop_documents','updated_by'),
      ('coop_document_revisions','department_staff_id'),('company_responses','department_staff_id'),
      ('company_response_history','department_staff_id'))) <> 5
  THEN RAISE EXCEPTION 'Unexpected Staff actor column contract'; END IF;
END $preflight$;
ALTER TABLE public.coop_documents ADD COLUMN created_by_admin uuid REFERENCES public.super_admins(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE public.coop_documents ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE public.coop_documents ADD COLUMN updated_by_admin uuid REFERENCES public.super_admins(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE public.coop_documents ALTER COLUMN updated_by DROP NOT NULL;
ALTER TABLE public.coop_document_revisions ADD COLUMN super_admin_id uuid REFERENCES public.super_admins(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE public.coop_document_revisions ALTER COLUMN department_staff_id DROP NOT NULL;
ALTER TABLE public.company_responses ADD COLUMN super_admin_id uuid REFERENCES public.super_admins(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE public.company_responses ALTER COLUMN department_staff_id DROP NOT NULL;
ALTER TABLE public.company_response_history ADD COLUMN super_admin_id uuid REFERENCES public.super_admins(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE public.company_response_history ALTER COLUMN department_staff_id DROP NOT NULL;
ALTER TABLE public.coop_request_reviews ADD COLUMN super_admin_id uuid REFERENCES public.super_admins(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE public.coop_documents ADD CONSTRAINT coop_documents_creator_actor_check CHECK (num_nonnulls(created_by,created_by_admin)=1);
ALTER TABLE public.coop_documents ADD CONSTRAINT coop_documents_updater_actor_check CHECK (num_nonnulls(updated_by,updated_by_admin)=1);
ALTER TABLE public.coop_document_revisions ADD CONSTRAINT coop_document_revisions_actor_check CHECK (num_nonnulls(department_staff_id,super_admin_id)=1);
ALTER TABLE public.company_responses ADD CONSTRAINT company_responses_actor_check CHECK (num_nonnulls(department_staff_id,super_admin_id)=1);
ALTER TABLE public.company_response_history ADD CONSTRAINT company_response_history_actor_check CHECK (num_nonnulls(department_staff_id,super_admin_id)=1);
ALTER TABLE public.coop_request_reviews DROP CONSTRAINT coop_reviews_actor_check RESTRICT;
ALTER TABLE public.coop_request_reviews ADD CONSTRAINT coop_reviews_actor_check CHECK (((((((actor_role)::text = 'student'::text) AND (student_id IS NOT NULL) AND (teacher_id IS NULL) AND (department_staff_id IS NULL)) OR (((actor_role)::text = 'department_staff'::text) AND (department_staff_id IS NOT NULL) AND (teacher_id IS NULL) AND (student_id IS NULL)) OR (((actor_role)::text = ANY (ARRAY[('teacher'::character varying)::text, ('department_head'::character varying)::text])) AND (teacher_id IS NOT NULL) AND (department_staff_id IS NULL) AND (student_id IS NULL)))) AND super_admin_id IS NULL) OR (actor_role='super_admin' AND super_admin_id IS NOT NULL AND num_nonnulls(student_id,teacher_id,department_staff_id)=0));
ALTER TABLE public.coop_request_reviews DROP CONSTRAINT coop_reviews_transition_check RESTRICT;
ALTER TABLE public.coop_request_reviews ADD CONSTRAINT coop_reviews_transition_check CHECK ((((((actor_role)::text = 'student'::text) AND ((decision)::text = 'submit'::text) AND ((from_status)::text = 'new'::text) AND ((to_status)::text = 'advisor_review'::text)) OR (((actor_role)::text = ANY (ARRAY[('student'::character varying)::text, ('department_staff'::character varying)::text])) AND ((decision)::text = 'cancel'::text) AND ((from_status)::text = ANY (ARRAY[('submitted'::character varying)::text, ('advisor_review'::character varying)::text, ('staff_review'::character varying)::text, ('department_head_review'::character varying)::text])) AND ((to_status)::text = 'cancelled'::text)) OR (((actor_role)::text = 'teacher'::text) AND ((from_status)::text = ANY (ARRAY[('submitted'::character varying)::text, ('advisor_review'::character varying)::text])) AND ((((decision)::text = 'approve'::text) AND ((to_status)::text = 'department_head_review'::text)) OR (((decision)::text = 'reject'::text) AND ((to_status)::text = 'rejected'::text)))) OR (((actor_role)::text = 'department_head'::text) AND ((from_status)::text = 'department_head_review'::text) AND ((((decision)::text = 'approve'::text) AND ((to_status)::text = 'approved'::text)) OR (((decision)::text = 'reject'::text) AND ((to_status)::text = 'rejected'::text)))))) OR (actor_role='super_admin' AND decision='cancel' AND from_status IN ('submitted','advisor_review','staff_review','department_head_review') AND to_status='cancelled')) NOT VALID;
-- Staff-owned rows retain their actor; new Admin columns remain NULL on all old rows.
CREATE TRIGGER coop_documents_admin_creator_immutable BEFORE UPDATE ON public.coop_documents
  FOR EACH ROW EXECUTE FUNCTION public.coop_activity_admin_creator_guard();
DO $postflight$
BEGIN
  IF (SELECT count(*) FROM pg_constraint WHERE connamespace='public'::regnamespace
    AND conname IN ('coop_documents_creator_actor_check','coop_documents_updater_actor_check',
      'coop_document_revisions_actor_check','company_responses_actor_check','company_response_history_actor_check',
      'coop_reviews_actor_check','coop_reviews_transition_check')) <> 7
    OR (SELECT count(*) FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
      WHERE c.relnamespace='public'::regnamespace AND NOT a.attisdropped AND a.atttypid='uuid'::regtype
      AND (c.relname,a.attname::text) IN (('coop_documents','created_by_admin'),('coop_documents','updated_by_admin'),
        ('coop_document_revisions','super_admin_id'),('company_responses','super_admin_id'),
        ('company_response_history','super_admin_id'),('coop_request_reviews','super_admin_id'))) <> 6
    OR (SELECT count(*) FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
      JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=k.conkey[1]
      WHERE c.relnamespace='public'::regnamespace AND k.contype='f' AND k.convalidated
        AND k.confrelid='public.super_admins'::regclass AND cardinality(k.conkey)=1
        AND k.confupdtype='c' AND k.confdeltype='r'
        AND (c.relname,a.attname::text) IN (('coop_documents','created_by_admin'),('coop_documents','updated_by_admin'),
          ('coop_document_revisions','super_admin_id'),('company_responses','super_admin_id'),
          ('company_response_history','super_admin_id'),('coop_request_reviews','super_admin_id'))) <> 6
  THEN RAISE EXCEPTION 'Staff actor postflight failed'; END IF;
END $postflight$;
COMMIT;
