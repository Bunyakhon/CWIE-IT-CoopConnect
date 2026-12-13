const allowed = JSON.stringify(Object.keys(require('../services/superAdmin.policy').PERMISSIONS)).replaceAll("'", "''");
module.exports = {
  constraints: [
    { table_name: 'super_admins', name: 'super_admin_identity_check', type: 'c', definition: "CHECK ((teacher_id IS NULL AND email IS NOT NULL AND first_name IS NOT NULL AND last_name IS NOT NULL AND password_hash IS NOT NULL AND credential_stamp IS NULL) OR (teacher_id IS NOT NULL AND email IS NULL AND first_name IS NULL AND last_name IS NULL AND password_hash IS NULL AND credential_stamp IS NOT NULL AND credential_stamp ~ '^[0-9a-f]{64}$'))" },
    { table_name: 'super_admins', name: 'super_admin_permissions_check', type: 'c', definition: `CHECK (jsonb_typeof(permissions) = 'array' AND permissions <@ '${allowed}'::jsonb AND session_version >= 0 AND email = lower(btrim(email)))` },
    { table_name: 'admin_account_controls', name: 'admin_account_controls_check', type: 'c', definition: "CHECK (actor_type IN ('student','teacher','department_staff','super_admin') AND version >= 0 AND revoked_before >= 0)" },
    { table_name: 'system_settings', name: 'system_settings_allowlist_check', type: 'c', definition: "CHECK (version >= 0 AND CASE WHEN key = 'admin.page_size' AND jsonb_typeof(value) = 'number' AND value::text ~ '^[0-9]+$' THEN (value::text)::numeric BETWEEN 10 AND 100 WHEN key = 'coop.request_period' AND jsonb_typeof(value) = 'object' THEN value - 'academic_period_id' = '{}'::jsonb AND value ? 'academic_period_id' AND (value->'academic_period_id' = 'null'::jsonb OR (jsonb_typeof(value->'academic_period_id') = 'string' AND value->>'academic_period_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')) ELSE false END)" },
  ],
  functions: [{ name: 'admin_audit_log_guard', definition: "CREATE OR REPLACE FUNCTION public.admin_audit_log_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Admin audit history is append-only'; END; $$" }],
  triggers: [
    { table_name: 'admin_audit_logs', name: 'admin_audit_logs_immutable', definition: 'CREATE TRIGGER admin_audit_logs_immutable BEFORE DELETE OR UPDATE ON public.admin_audit_logs FOR EACH ROW EXECUTE FUNCTION public.admin_audit_log_guard()' },
    { table_name: 'admin_audit_logs', name: 'admin_audit_logs_no_truncate', definition: 'CREATE TRIGGER admin_audit_logs_no_truncate BEFORE TRUNCATE ON public.admin_audit_logs FOR EACH STATEMENT EXECUTE FUNCTION public.admin_audit_log_guard()' },
  ],
};
