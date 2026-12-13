const { checks } = require('../models/placement.schema');
module.exports = {
  constraints: [
    {table_name:'coop_work_locations',name:'work_locations_request_owner_fk',type:'f',definition:'FOREIGN KEY (coop_request_id, student_id) REFERENCES coop_requests(id, student_id) ON UPDATE CASCADE ON DELETE RESTRICT'},
    {table_name:'job_posting_reviews',name:'job_reviews_exactly_one_actor_check',type:'c',definition:'CHECK ((department_staff_id IS NOT NULL AND super_admin_id IS NULL) OR (department_staff_id IS NULL AND super_admin_id IS NOT NULL))'},
    ...Object.entries(checks).flatMap(([table,items])=>Object.entries(items).map(([name,sql])=>({table_name:table,name,type:'c',definition:`CHECK (${sql})`}))),
  ],
  functions:[{name:'recommendation_review_history_guard',definition:"CREATE OR REPLACE FUNCTION public.recommendation_review_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Recommendation moderation history is append-only'; END; $$"}],
  triggers:[{table_name:'company_recommendation_reviews',name:'recommendation_reviews_immutable',definition:'CREATE TRIGGER recommendation_reviews_immutable BEFORE DELETE OR UPDATE ON public.company_recommendation_reviews FOR EACH ROW EXECUTE FUNCTION public.recommendation_review_history_guard()'},
    {table_name:'company_recommendation_reviews',name:'recommendation_reviews_no_truncate',definition:'CREATE TRIGGER recommendation_reviews_no_truncate BEFORE TRUNCATE ON public.company_recommendation_reviews FOR EACH STATEMENT EXECUTE FUNCTION public.recommendation_review_history_guard()'}],
};
