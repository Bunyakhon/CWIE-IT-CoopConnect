// Composite references enforce the same academic year without changing legacy rows.
const constraints = [
  { table_name: 'coop_activities', name: 'coop_activities_id_year_key', type: 'u', fields: ['id','academic_year'], definition: 'UNIQUE (id, academic_year)' },
  { table_name: 'coop_activity_groups', name: 'coop_activity_groups_id_year_key', type: 'u', fields: ['id','academic_year'], definition: 'UNIQUE (id, academic_year)' },
  { table_name: 'coop_activities', name: 'coop_activities_academic_year_check', type: 'c', definition: 'CHECK (academic_year IS NULL OR academic_year BETWEEN 1 AND 9999)' },
  { table_name: 'coop_activities', name: 'coop_activities_public_year_check', type: 'c', definition: 'CHECK (NOT show_on_index OR academic_year IS NOT NULL)' },
  { table_name: 'coop_activities', name: 'coop_activities_all_day_check', type: 'c', definition: "CHECK (NOT is_all_day OR ((starts_at AT TIME ZONE 'Asia/Bangkok')::time = TIME '00:00' AND (ends_at AT TIME ZONE 'Asia/Bangkok')::time = TIME '00:00'))" },
  { table_name: 'coop_activity_groups', name: 'coop_activity_groups_values_check', type: 'c', definition: 'CHECK (academic_year BETWEEN 1 AND 9999 AND cohort_year BETWEEN 1 AND 9999 AND year_level >= 1 AND display_order >= 0 AND version >= 1 AND length(btrim(display_name)) BETWEEN 1 AND 200)' },
  { table_name: 'coop_activity_groups', name: 'coop_activity_groups_header_tone_check', type: 'c', definition: "CHECK (header_tone IN ('neutral','yellow','blue'))" },
  { table_name: 'coop_activities', name: 'coop_activities_presentation_check', type: 'c', definition: `CHECK (
    jsonb_typeof(schedule_presentation) = 'object'
    AND schedule_presentation - ARRAY['row_order','column_ids','tone','text_format'] = '{}'::jsonb
    AND CASE WHEN jsonb_typeof(schedule_presentation->'row_order') = 'number' THEN
      (schedule_presentation->>'row_order')::numeric BETWEEN 0 AND 2147483647 AND trunc((schedule_presentation->>'row_order')::numeric) = (schedule_presentation->>'row_order')::numeric
      ELSE NOT (schedule_presentation ? 'row_order') END
    AND CASE WHEN jsonb_typeof(schedule_presentation->'column_ids') = 'array' THEN
      academic_year IS NOT NULL AND jsonb_array_length(schedule_presentation->'column_ids') BETWEEN 1 AND 200
      AND NOT jsonb_path_exists(schedule_presentation, '$.column_ids[*] ? (@.type() != "string")')
      ELSE NOT (schedule_presentation ? 'column_ids') END
    AND CASE WHEN schedule_presentation ? 'tone' THEN jsonb_typeof(schedule_presentation->'tone') = 'string' AND schedule_presentation->>'tone' IN ('neutral','exam','practice') ELSE true END
    AND CASE WHEN schedule_presentation ? 'text_format' THEN jsonb_typeof(schedule_presentation->'text_format') = 'string' AND schedule_presentation->>'text_format' IN ('plain','marks') ELSE true END
  )` },
  { table_name: 'coop_activity_targets', name: 'coop_activity_targets_activity_year_fk', type: 'f', fields: ['activity_id','academic_year'], target: 'coop_activities', targetFields: ['id','academic_year'], definition: 'FOREIGN KEY (activity_id, academic_year) REFERENCES coop_activities(id, academic_year) ON DELETE RESTRICT' },
  { table_name: 'coop_activity_targets', name: 'coop_activity_targets_group_year_fk', type: 'f', fields: ['group_id','academic_year'], target: 'coop_activity_groups', targetFields: ['id','academic_year'], definition: 'FOREIGN KEY (group_id, academic_year) REFERENCES coop_activity_groups(id, academic_year) ON DELETE RESTRICT' },
];
module.exports = { constraints };
