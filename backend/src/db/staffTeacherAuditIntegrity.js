// Explicit initialization only; importing this module does not execute DDL.
const tables = ['staff_account_audit_logs', 'staff_teacher_retention_clearances'];
const guardBody = "BEGIN RAISE EXCEPTION 'Staff account history is append-only'; END;";
// Hash tuple versions and schema definitions, never account values or secrets.
// Conservative V1: any unrelated application write also invalidates clearance.
const revisionBody = `DECLARE r record; row_revision text; structure text; parts text := '';
BEGIN
  FOR r IN SELECT c.oid,n.nspname,c.relname,c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind IN ('r','p') AND (n.nspname='public' OR c.oid IN
      (SELECT conrelid FROM pg_constraint WHERE contype='f' AND confrelid=to_regclass('public.teachers')))
      AND NOT (n.nspname='public' AND c.relname IN
        ('admin_account_controls','admin_audit_logs','staff_account_audit_logs','staff_teacher_retention_clearances'))
    ORDER BY n.nspname,c.relname
  LOOP
    IF r.relrowsecurity THEN RAISE EXCEPTION 'Retention visibility is restricted'; END IF;
    EXECUTE format('SELECT encode(sha256(convert_to(coalesce(string_agg(tableoid::text || '':'' || ctid::text || '':'' || xmin::text, '','' ORDER BY tableoid,ctid),''''),''UTF8'')),''hex'') FROM %I.%I',r.nspname,r.relname) INTO row_revision;
    SELECT coalesce(string_agg(a.attname || ':' || format_type(a.atttypid,a.atttypmod) || ':' || a.attnotnull::text,',' ORDER BY a.attnum),'')
      INTO structure FROM pg_attribute a WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped;
    parts := parts || r.oid::text || ':' || r.nspname || '.' || r.relname || ':' || structure || ':' || row_revision || ';';
  END LOOP;
  RETURN encode(sha256(convert_to(parts,'UTF8')),'hex');
END;`;
module.exports = {
  guardBody, revisionBody,
  constraints: [
    { table_name: tables[0], name: 'staff_account_audit_values', type: 'c', definition: "CHECK (actor_type='department_staff' AND ((action IN ('CREATE_TEACHER','UPDATE_TEACHER','RESET_PASSWORD','DEACTIVATE_TEACHER','REACTIVATE_TEACHER','DELETE_TEACHER') AND department IS NOT NULL AND length(btrim(department))>0) OR (action='C04_CATALOG_CHANGE' AND (department IS NULL OR length(btrim(department))>0))) AND result='SUCCESS' AND reason IN ('STAFF_REQUEST','RETENTION_CLEARED') AND jsonb_typeof(changes)='object')" },
    { table_name: tables[1], name: 'staff_teacher_retention_values', type: 'c', definition: "CHECK (policy_code='NO_RETAINED_DEPENDENCIES_V1' AND control_version>=0 AND control_revoked_before>=0 AND length(btrim(department))>0 AND dependency_revision ~ '^[0-9a-f]{64}$')" },
  ],
  functions: [{ name: 'staff_account_history_guard', definition: `CREATE OR REPLACE FUNCTION public.staff_account_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$ ${guardBody} $$` },
    { name: 'staff_teacher_dependency_revision', definition: `CREATE OR REPLACE FUNCTION public.staff_teacher_dependency_revision() RETURNS text LANGUAGE plpgsql STABLE AS $$ ${revisionBody} $$` }],
  triggers: tables.flatMap(table => [
    { table_name: table, name: `${table}_immutable`, definition: `CREATE TRIGGER ${table}_immutable BEFORE DELETE OR UPDATE ON public.${table} FOR EACH ROW EXECUTE FUNCTION public.staff_account_history_guard()` },
    { table_name: table, name: `${table}_no_truncate`, definition: `CREATE TRIGGER ${table}_no_truncate BEFORE TRUNCATE ON public.${table} FOR EACH STATEMENT EXECUTE FUNCTION public.staff_account_history_guard()` },
  ]),
};
