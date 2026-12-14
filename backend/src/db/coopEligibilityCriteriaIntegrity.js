// Model-driven initialization contract; never executed by application startup.
module.exports = {
  constraints: [
    { table_name: 'system_settings', name: 'system_settings_coop_period_actor', type: 'c', definition: "CHECK ((updated_by IS NOT NULL AND updated_by_staff IS NULL) OR (key='coop.request_period' AND updated_by IS NULL AND updated_by_staff IS NOT NULL))" },
    { table_name: 'coop_eligibility_criteria_sets', name: 'coop_criteria_values', type: 'c', definition: "CHECK (program IN ('IT','INE') AND academic_year BETWEEN 1 AND 9999 AND gpax_threshold BETWEEN 0.00 AND 4.00 AND gpax_operator='gt' AND revision>0 AND archived_at IS NULL)" },
    { table_name: 'coop_prerequisite_catalog_courses', name: 'coop_catalog_criteria_values', type: 'c', definition: "CHECK (archived_at IS NULL AND ((criteria_set_id IS NULL AND minimum_grade IS NULL) OR (criteria_set_id IS NOT NULL AND minimum_grade IS NOT NULL AND minimum_grade IN ('A','B+','B','C+','C'))))" },
    { table_name: 'coop_prerequisite_catalog_courses', name: 'coop_catalog_set_program_fk', type: 'f', definition: 'FOREIGN KEY (criteria_set_id, program) REFERENCES coop_eligibility_criteria_sets(id, program) ON UPDATE RESTRICT ON DELETE RESTRICT' },
  ],
};
