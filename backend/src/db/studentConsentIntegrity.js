const constraints = [
  { table_name: 'student_consent_documents', name: 'student_consent_values', type: 'c', definition: `CHECK (
    document_code='IT-FITM-CO-03-1' AND revision>0 AND file_size BETWEEN 1 AND 8388608
    AND template_version ~ '^[0-9]+$' AND template_sha256 ~ '^[0-9a-f]{64}$'
    AND file_sha256 ~ '^[0-9a-f]{64}$' AND command_sha256 ~ '^[0-9a-f]{64}$'
    AND actor_student_id=student_id AND jsonb_typeof(fields)='object' AND jsonb_typeof(font_sizes)='object'
    AND storage_path=('student-documents/'||student_id::text||'/IT-FITM-CO-03-1/'||id::text||'.pdf')
    AND ((status='filled' AND signed_at IS NULL AND signer_evidence IS NULL)
      OR (status='signed' AND signed_at IS NOT NULL AND source_document_id IS NOT NULL
        AND jsonb_typeof(signer_evidence)='object'
        AND (signer_evidence->>'identity_status') IS NOT DISTINCT FROM 'unverified'
        AND (signer_evidence->>'declared_role') IS NOT DISTINCT FROM 'guardian'
        AND (signer_evidence->>'confirmed_intent') IS NOT DISTINCT FROM 'true'
        AND (signer_evidence->>'reviewed_document') IS NOT DISTINCT FROM 'true'
        AND (signer_evidence->>'declaration_version') IS NOT DISTINCT FROM 'guardian-intent-v1'
        AND (signer_evidence#>>'{submitted_by,id}') IS NOT DISTINCT FROM actor_student_id::text
        AND (signer_evidence#>>'{submitted_by,actor_type}') IS NOT DISTINCT FROM 'student'))
  )` },
];
const functions = [{ name: 'fitm_student_consent_guard', definition: `CREATE OR REPLACE FUNCTION public.fitm_student_consent_guard() RETURNS trigger LANGUAGE plpgsql AS $consent$
DECLARE prior public.student_consent_documents%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Consent document history is immutable'; END IF;
  PERFORM 1 FROM public.students WHERE id=NEW.student_id AND track='co_op' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid consent owner'; END IF;
  SELECT * INTO prior FROM public.student_consent_documents WHERE student_id=NEW.student_id AND document_code=NEW.document_code ORDER BY revision DESC LIMIT 1;
  IF NEW.revision<>COALESCE(prior.revision,0)+1 OR NEW.source_document_id IS DISTINCT FROM prior.id THEN RAISE EXCEPTION 'Stale consent revision'; END IF;
  IF prior.id IS NOT NULL AND (NEW.template_version IS DISTINCT FROM prior.template_version OR NEW.template_sha256 IS DISTINCT FROM prior.template_sha256) THEN RAISE EXCEPTION 'Template revision change requires explicit migration'; END IF;
  IF NEW.status='signed' THEN
    IF prior.status IS DISTINCT FROM 'filled' OR NEW.fields IS DISTINCT FROM prior.fields OR NEW.font_sizes IS DISTINCT FROM prior.font_sizes
      OR (NEW.signer_evidence->>'source_file_sha256') IS DISTINCT FROM prior.file_sha256 THEN RAISE EXCEPTION 'Signing must reference immutable filled bytes'; END IF;
  END IF;
  RETURN NEW;
END $consent$;` }];
const triggers = [
  { table_name: 'student_consent_documents', name: 'student_consent_append', definition: 'CREATE TRIGGER student_consent_append BEFORE INSERT OR UPDATE OR DELETE ON public.student_consent_documents FOR EACH ROW EXECUTE FUNCTION public.fitm_student_consent_guard()' },
  { table_name: 'student_consent_documents', name: 'student_consent_no_truncate', definition: 'CREATE TRIGGER student_consent_no_truncate BEFORE TRUNCATE ON public.student_consent_documents FOR EACH STATEMENT EXECUTE FUNCTION public.fitm_student_consent_guard()' },
];
module.exports = { constraints, functions, triggers };
