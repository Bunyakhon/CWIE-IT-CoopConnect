const table_name = 'student_resumes';
const checks = {
  student_resumes_name: "length(btrim(resume_name)) BETWEEN 1 AND 120",
  student_resumes_template: "template_key = 'classic' AND template_version = 1 AND language IN ('th','en')",
  student_resumes_data: "jsonb_typeof(resume_data) = 'object' AND octet_length(resume_data::text) <= 100000",
  student_resumes_version: 'version >= 1',
  student_resumes_selection: "(NOT is_matching AND selected_data IS NULL AND selected_version IS NULL AND selected_file_id IS NULL AND selected_storage_path IS NULL AND selected_at IS NULL) OR (is_matching AND selected_data IS NOT NULL AND selected_version IS NOT NULL AND jsonb_typeof(selected_data) = 'object' AND octet_length(selected_data::text) <= 110000 AND selected_version BETWEEN 1 AND version AND selected_file_id IS NOT NULL AND selected_storage_path IS NOT NULL AND selected_at IS NOT NULL)",
};
module.exports = { checks, constraints: [...Object.entries(checks).map(([name, expression]) => ({ table_name, name, type: 'c', definition: `CHECK (${expression})` })),
  { table_name, name:'student_resumes_selected_owner',type:'f',definition:'FOREIGN KEY (selected_file_id, student_id) REFERENCES student_files(id, student_id) ON UPDATE CASCADE ON DELETE RESTRICT' }], functions: [], triggers: [] };
