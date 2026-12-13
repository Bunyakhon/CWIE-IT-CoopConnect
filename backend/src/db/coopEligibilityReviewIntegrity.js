const constraints = [
  { table_name: 'coop_requests', name: 'c04_request_snapshot_pair', type: 'c', definition: "CHECK ((eligibility_criteria_set_id IS NULL AND eligibility_criteria_snapshot IS NULL) OR (eligibility_criteria_set_id IS NOT NULL AND eligibility_criteria_snapshot IS NOT NULL AND jsonb_typeof(eligibility_criteria_snapshot)='object' AND eligibility_criteria_snapshot ? 'id' AND (eligibility_criteria_snapshot->>'id') IS NOT NULL AND (eligibility_criteria_snapshot->>'id')::uuid=eligibility_criteria_set_id))" },
  { table_name: 'coop_request_eligibility_reviews', name: 'c04_review_values', type: 'c', definition: "CHECK (revision>0 AND academic_revision>=0 AND criteria_revision>0 AND decision IN ('verify','return') AND length(btrim(reason))>0)" },
];
const snapshotBody = `DECLARE expected jsonb; context record;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.eligibility_criteria_snapshot IS DISTINCT FROM OLD.eligibility_criteria_snapshot OR NEW.eligibility_criteria_set_id IS DISTINCT FROM OLD.eligibility_criteria_set_id
      OR (OLD.eligibility_criteria_snapshot IS NOT NULL AND (NEW.academic_period_id IS DISTINCT FROM OLD.academic_period_id OR NEW.student_id IS DISTINCT FROM OLD.student_id)) THEN
      RAISE EXCEPTION 'C04 submitted criteria snapshots are immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.eligibility_criteria_snapshot IS NULL THEN RETURN NEW; END IF;
  SELECT c.*,p.academic_year AS period_year,s.major,s.gpa INTO context
    FROM public.coop_eligibility_criteria_sets c JOIN public.coop_academic_periods p ON p.id=NEW.academic_period_id
    JOIN public.students s ON s.id=NEW.student_id WHERE c.id=NEW.eligibility_criteria_set_id FOR SHARE OF c;
  IF NOT FOUND OR NOT context.is_active OR context.archived_at IS NOT NULL OR context.program IS DISTINCT FROM context.major OR context.academic_year IS DISTINCT FROM context.period_year THEN
    RAISE EXCEPTION 'C04 criteria scope is not current' USING ERRCODE='23514';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('course_code',course_code,'course_name',course_name,'english_name',english_name,'minimum_grade',minimum_grade,'display_order',display_order)
    ORDER BY display_order,course_code),'[]'::jsonb) INTO expected FROM public.coop_prerequisite_catalog_courses WHERE criteria_set_id=context.id AND program=context.program AND is_active AND archived_at IS NULL;
  expected=jsonb_build_object('id',context.id,'revision',context.revision,'academic_year',context.academic_year,'program',context.program,
    'threshold',context.gpax_threshold::text,'operator',context.gpax_operator,'gpax',context.gpa::text,'courses',expected);
  IF NEW.eligibility_criteria_snapshot IS DISTINCT FROM expected THEN RAISE EXCEPTION 'C04 criteria snapshot drift' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END`;
const reviewBody = `DECLARE request_row record; latest integer; academic integer;
BEGIN
  SELECT r.eligibility_criteria_snapshot,s.major INTO request_row FROM public.coop_requests r JOIN public.students s ON s.id=r.student_id WHERE r.id=NEW.coop_request_id;
  IF NOT FOUND OR request_row.eligibility_criteria_snapshot IS NULL OR (request_row.eligibility_criteria_snapshot->>'revision')::integer<>NEW.criteria_revision
    OR request_row.major IS DISTINCT FROM request_row.eligibility_criteria_snapshot->>'program'
    OR NOT EXISTS(SELECT 1 FROM public.department_staffs s JOIN public.coop_prerequisite_catalog_grants g ON g.department_staff_id=s.id
      WHERE s.id=NEW.department_staff_id AND s.is_active AND g.is_active AND g.permission='coop_eligibility.review' AND g.program=request_row.major) THEN
    RAISE EXCEPTION 'C04 review scope or criteria revision invalid' USING ERRCODE='23514';
  END IF;
  SELECT coalesce(max(revision),0) INTO latest FROM public.coop_request_eligibility_reviews WHERE coop_request_id=NEW.coop_request_id;
  SELECT coalesce((SELECT revision FROM public.coop_request_academic_states WHERE coop_request_id=NEW.coop_request_id),0) INTO academic;
  IF NEW.revision<>latest+1 OR NEW.academic_revision<>academic THEN RAISE EXCEPTION 'C04 review revision drift' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END`;
const functions = [
  { name: 'c04_request_snapshot_guard', definition: `CREATE FUNCTION public.c04_request_snapshot_guard() RETURNS trigger LANGUAGE plpgsql AS $c04$${snapshotBody}$c04$` },
  { name: 'c04_review_insert_guard', definition: `CREATE FUNCTION public.c04_review_insert_guard() RETURNS trigger LANGUAGE plpgsql AS $c04$${reviewBody}$c04$` },
];
const triggers = [
  { table_name: 'coop_requests', name: 'c04_request_snapshot_guard', definition: 'CREATE TRIGGER c04_request_snapshot_guard BEFORE INSERT OR UPDATE ON public.coop_requests FOR EACH ROW EXECUTE FUNCTION public.c04_request_snapshot_guard()' },
  { table_name: 'coop_request_eligibility_reviews', name: 'c04_review_insert_guard', definition: 'CREATE TRIGGER c04_review_insert_guard BEFORE INSERT ON public.coop_request_eligibility_reviews FOR EACH ROW EXECUTE FUNCTION public.c04_review_insert_guard()' },
  { table_name: 'coop_request_eligibility_reviews', name: 'c04_review_immutable', definition: 'CREATE TRIGGER c04_review_immutable BEFORE UPDATE OR DELETE ON public.coop_request_eligibility_reviews FOR EACH ROW EXECUTE FUNCTION public.coop_academic_immutable()' },
];
module.exports = { constraints, functions, triggers };
