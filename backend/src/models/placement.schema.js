// Shared SQL contracts for Week 2 models, explicit initialization and readiness.
const whitespace = "U&'\\0009\\000A\\000B\\000C\\000D\\0020\\0085\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF'";
const checks = {
  coop_work_locations: {
    work_locations_version_check: 'version > 0',
    work_locations_address_check: 'address IS NULL OR char_length(address) <= 2000',
    work_locations_url_check: 'char_length(google_maps_url) > 0 AND char_length(google_maps_url) <= 2048',
    work_locations_https_check: "google_maps_url LIKE 'https://%'",
    work_locations_components_check: "address_components IS NULL OR (jsonb_typeof(address_components)='object' AND pg_column_size(address_components)<=16384)",
  },
  company_recommendations: {
    recommendations_version_check: 'version > 0',
    recommendations_value_check: "recommendation IN ('recommended','not_recommended','unsure')",
    recommendations_reason_check: `char_length(btrim(reason,${whitespace})) > 0 AND char_length(reason) <= 2000 AND reason !~ '[\\x01-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]'`,
    recommendations_consent_check: '(publication_consent AND consented_at IS NOT NULL) OR (NOT publication_consent AND consented_at IS NULL)',
    recommendations_moderation_check: "(NOT publication_consent AND moderation_status='private' AND approved_version IS NULL AND moderated_at IS NULL) OR (publication_consent AND ((moderation_status='pending_review' AND approved_version IS NULL AND moderated_at IS NULL) OR (moderation_status='approved' AND approved_version IS NOT NULL AND approved_version=version AND moderated_at IS NOT NULL) OR (moderation_status='rejected' AND approved_version IS NULL AND moderated_at IS NOT NULL)))",
  },
  company_recommendation_reviews: {
    recommendation_reviews_version_check: 'revision > 0',
    recommendation_reviews_actor_check: '(department_staff_id IS NOT NULL AND super_admin_id IS NULL) OR (department_staff_id IS NULL AND super_admin_id IS NOT NULL)',
    recommendation_reviews_decision_check: "decision IN ('approve','reject') AND (reason IS NULL OR char_length(reason)<=2000) AND (decision<>'reject' OR (reason IS NOT NULL AND char_length(btrim(reason))>0))",
  },
};
const references = [
  ['job_posting_reviews','super_admin_id','super_admins'],
  ['coop_work_locations','coop_request_id','coop_requests'],
  ['coop_work_locations','student_id','students'],
  ['company_recommendations','coop_request_id','coop_requests'],
  ['company_recommendations','company_id','companies'],
  ['company_recommendation_reviews','recommendation_id','company_recommendations'],
  ['company_recommendation_reviews','department_staff_id','department_staffs'],
  ['company_recommendation_reviews','super_admin_id','super_admins'],
].map(([table,field,target]) => ({table,field,target,key:'id',onDelete:'RESTRICT',onUpdate:'CASCADE'}));
const indexes = [
  {table_name:'job_posting_reviews',name:'job_reviews_super_admin_idx',fields:['super_admin_id'],predicate:'super_admin_id IS NOT NULL',unique:false},
  {table_name:'coop_work_locations',name:'work_locations_request_key',fields:['coop_request_id'],predicate:null,unique:true},
  {table_name:'coop_work_locations',name:'work_locations_preliminary_student_key',fields:['student_id'],predicate:'coop_request_id IS NULL',unique:true},
  {table_name:'coop_requests',name:'coop_requests_id_student_key',fields:['id','student_id'],predicate:null,unique:true},
  {table_name:'company_recommendations',name:'recommendations_request_key',fields:['coop_request_id'],predicate:null,unique:true},
  {table_name:'company_recommendations',name:'recommendations_company_state_idx',fields:['company_id','moderation_status','updated_at','id'],predicate:null,unique:false},
  {table_name:'company_recommendation_reviews',name:'recommendation_reviews_revision_key',fields:['recommendation_id','revision'],predicate:null,unique:true},
  ...['department_staff_id','super_admin_id'].map(field=>({table_name:'company_recommendation_reviews',name:`recommendation_reviews_${field}_idx`,fields:[field],predicate:`${field} IS NOT NULL`,unique:false})),
];
module.exports = { checks, references, indexes };
