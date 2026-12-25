// Additive PostgreSQL checks shared by explicit model-driven initialization and preview.
const checks = {
  coop_topic_documents: {
    co09_document_version: 'version >= 1',
    co09_document_status: "review_status IN ('missing','pending','needs_revision','approved')",
    co09_document_url: "document_url = '' OR (document_url LIKE 'https://%' AND length(document_url) <= 2000)",
    co09_document_file: "(storage_path IS NULL AND original_name IS NULL AND file_size IS NULL AND mime_type IS NULL AND uploaded_at IS NULL) OR (storage_path IS NOT NULL AND original_name IS NOT NULL AND file_size IS NOT NULL AND file_size > 0 AND file_size <= 10485760 AND mime_type IS NOT NULL AND mime_type = 'application/pdf' AND uploaded_at IS NOT NULL)",
    co09_document_review: "(review_status IN ('missing','pending') AND reviewed_at IS NULL AND reviewed_by IS NULL AND review_reason = '') OR (review_status IN ('needs_revision','approved') AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL AND (review_status <> 'needs_revision' OR length(btrim(review_reason)) > 0))",
    co09_document_submission: "(review_status = 'missing' AND storage_path IS NULL AND document_url = '') OR (review_status <> 'missing' AND (storage_path IS NOT NULL OR document_url <> ''))",
  },
  coop_topic_exams: {
    co09_exam_version: 'version >= 1',
    co09_exam_status: "status IN ('scheduled','rescheduled','cancelled','completed')",
    co09_exam_times: "((starts_at IS NULL AND ends_at IS NULL AND status = 'cancelled') OR (starts_at IS NOT NULL AND ends_at IS NOT NULL AND starts_at < ends_at))",
    co09_exam_mode: "mode IN ('onsite','online') AND (status = 'cancelled' OR (mode = 'onsite' AND length(btrim(location)) > 0) OR (mode = 'online' AND meeting_url LIKE 'https://%'))",
    co09_exam_reason: "status NOT IN ('rescheduled','cancelled') OR length(btrim(reason)) > 0",
    co09_exam_meeting_url: "meeting_url = '' OR meeting_url LIKE 'https://%'",
  },
  coop_topic_exam_committee_members: { co09_committee_values: "role IN ('chair','member','advisor') AND display_order >= 0" },
  coop_topic_exam_history: { co09_history_version: 'version >= 1' },
  coop_topic_submission_evidence: {
    co09_evidence_source: `jsonb_typeof(snapshot)='object' AND (
      (source='official_submit' AND classification='SUBMITTED' AND (snapshot #>> '{actor,id}') IS NOT DISTINCT FROM student_id::text AND (snapshot #>> '{actor,role}') IS NOT DISTINCT FROM 'student')
      OR (source='verified_register' AND classification IN ('NOT_SUBMITTED','SUBMITTED')
        AND length(btrim(COALESCE(snapshot->>'source_reference','')))>0 AND length(btrim(COALESCE(snapshot->>'verified_by','')))>0))`,
  },
};
const constraints = Object.entries(checks).flatMap(([table_name, values]) => Object.entries(values).map(([name, sql]) => ({ table_name, name, type: 'c', definition: `CHECK (${sql})`, key_count: 1 })));
const functions = [{ name: 'co09_submission_evidence_guard', definition: `CREATE OR REPLACE FUNCTION public.co09_submission_evidence_guard() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN RAISE EXCEPTION 'CO-09 submission evidence is append-only'; END; $$` }];
const triggers = [
  { table_name: 'coop_topic_submission_evidence', name: 'co09_submission_evidence_immutable', definition: 'CREATE TRIGGER co09_submission_evidence_immutable BEFORE UPDATE OR DELETE ON public.coop_topic_submission_evidence FOR EACH ROW EXECUTE FUNCTION public.co09_submission_evidence_guard()' },
  { table_name: 'coop_topic_submission_evidence', name: 'co09_submission_evidence_no_truncate', definition: 'CREATE TRIGGER co09_submission_evidence_no_truncate BEFORE TRUNCATE ON public.coop_topic_submission_evidence FOR EACH STATEMENT EXECUTE FUNCTION public.co09_submission_evidence_guard()' },
];
module.exports = { constraints, functions, triggers };
