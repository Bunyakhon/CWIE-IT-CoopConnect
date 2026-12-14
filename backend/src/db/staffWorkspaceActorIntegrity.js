// Typed actors for Staff workspace inheritance; existing lifecycle predicates are retained.
module.exports = { constraints: [
  {
    "name": "coop_documents_creator_actor_check",
    "definition": "CHECK (num_nonnulls(created_by,created_by_admin)=1)",
    "type": "c",
    "table_name": "coop_documents"
  },
  {
    "name": "coop_documents_updater_actor_check",
    "definition": "CHECK (num_nonnulls(updated_by,updated_by_admin)=1)",
    "type": "c",
    "table_name": "coop_documents"
  },
  {
    "name": "coop_document_revisions_actor_check",
    "definition": "CHECK (num_nonnulls(department_staff_id,super_admin_id)=1)",
    "type": "c",
    "table_name": "coop_document_revisions"
  },
  {
    "name": "company_responses_actor_check",
    "definition": "CHECK (num_nonnulls(department_staff_id,super_admin_id)=1)",
    "type": "c",
    "table_name": "company_responses"
  },
  {
    "name": "company_response_history_actor_check",
    "definition": "CHECK (num_nonnulls(department_staff_id,super_admin_id)=1)",
    "type": "c",
    "table_name": "company_response_history"
  },
  {
    "name": "coop_reviews_actor_check",
    "definition": "CHECK (((((((actor_role)::text = 'student'::text) AND (student_id IS NOT NULL) AND (teacher_id IS NULL) AND (department_staff_id IS NULL)) OR (((actor_role)::text = 'department_staff'::text) AND (department_staff_id IS NOT NULL) AND (teacher_id IS NULL) AND (student_id IS NULL)) OR (((actor_role)::text = ANY (ARRAY[('teacher'::character varying)::text, ('department_head'::character varying)::text])) AND (teacher_id IS NOT NULL) AND (department_staff_id IS NULL) AND (student_id IS NULL)))) AND super_admin_id IS NULL) OR (actor_role='super_admin' AND super_admin_id IS NOT NULL AND num_nonnulls(student_id,teacher_id,department_staff_id)=0))",
    "type": "c",
    "table_name": "coop_request_reviews"
  },
  {
    "name": "coop_reviews_transition_check",
    "definition": "CHECK (((((((actor_role)::text = 'student'::text) AND ((decision)::text = 'submit'::text) AND ((from_status)::text = 'new'::text) AND ((to_status)::text = 'advisor_review'::text)) OR (((actor_role)::text = ANY (ARRAY[('student'::character varying)::text, ('department_staff'::character varying)::text])) AND ((decision)::text = 'cancel'::text) AND ((from_status)::text = ANY (ARRAY[('submitted'::character varying)::text, ('advisor_review'::character varying)::text, ('staff_review'::character varying)::text, ('department_head_review'::character varying)::text])) AND ((to_status)::text = 'cancelled'::text)) OR (((actor_role)::text = 'teacher'::text) AND ((from_status)::text = ANY (ARRAY[('submitted'::character varying)::text, ('advisor_review'::character varying)::text])) AND ((((decision)::text = 'approve'::text) AND ((to_status)::text = 'department_head_review'::text)) OR (((decision)::text = 'reject'::text) AND ((to_status)::text = 'rejected'::text)))) OR (((actor_role)::text = 'department_head'::text) AND ((from_status)::text = 'department_head_review'::text) AND ((((decision)::text = 'approve'::text) AND ((to_status)::text = 'approved'::text)) OR (((decision)::text = 'reject'::text) AND ((to_status)::text = 'rejected'::text)))))) OR (actor_role='super_admin' AND decision='cancel' AND from_status IN ('submitted','advisor_review','staff_review','department_head_review') AND to_status='cancelled')) OR (actor_role IN ('department_staff','super_admin') AND decision='cancel' AND from_status IN ('approved','document_issued') AND to_status='cancelled')) NOT VALID",
    "type": "c",
    "table_name": "coop_request_reviews"
  }
] };

// Reuse the existing immutable Admin-creator guard; no new trigger function.
module.exports.triggers = [{ table_name: 'coop_documents', name: 'coop_documents_admin_creator_immutable',
  definition: 'CREATE TRIGGER coop_documents_admin_creator_immutable BEFORE UPDATE ON public.coop_documents FOR EACH ROW EXECUTE FUNCTION public.coop_activity_admin_creator_guard()' }];
