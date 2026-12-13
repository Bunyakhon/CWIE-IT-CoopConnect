// F06 typed actors and retained group revisions from database-schema.sql.
// Additive to the annual contract: do not change Staff readiness or enable Admin writes.
const constraints = [
  { table_name: 'coop_activities', name: 'coop_activities_creator_actor_check', type: 'c', definition: 'CHECK (num_nonnulls(created_by, created_by_admin) = 1)' },
  { table_name: 'coop_activities', name: 'coop_activities_updater_actor_check', type: 'c', definition: 'CHECK (num_nonnulls(updated_by, updated_by_admin) = 1)' },
  { table_name: 'coop_activity_history', name: 'coop_activity_history_actor_check', type: 'c', definition: 'CHECK (num_nonnulls(staff_id, admin_id) = 1)' },
  { table_name: 'coop_activity_group_history', name: 'coop_activity_group_history_actor_check', type: 'c', definition: 'CHECK (num_nonnulls(staff_id, admin_id) = 1)' },
  { table_name: 'coop_activity_group_history', name: 'coop_activity_group_history_action_check', type: 'c', definition: "CHECK ((action)::text = ANY ((ARRAY['created'::character varying, 'updated'::character varying])::text[]))" },
  { table_name: 'coop_activity_group_history', name: 'coop_activity_group_history_snapshot_check', type: 'c', definition: "CHECK (jsonb_typeof(snapshot) = 'object'::text)" },
  { table_name: 'coop_activity_group_history', name: 'coop_activity_group_history_version_check', type: 'c', definition: 'CHECK (version > 0)' },
  { table_name: 'coop_activity_group_history', name: 'coop_activity_group_history_version_key', type: 'u', fields: ['group_id','version'], definition: 'UNIQUE (group_id, version)' },
];
const functions = [
  { name: 'coop_activity_admin_creator_guard', definition: `CREATE OR REPLACE FUNCTION public.coop_activity_admin_creator_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
    IF NEW.created_by_admin IS DISTINCT FROM OLD.created_by_admin THEN
        RAISE EXCEPTION 'Activity Admin creator is immutable';
    END IF;
    RETURN NEW;
END;
$$;` },
  { name: 'coop_activity_group_history_guard', definition: `CREATE OR REPLACE FUNCTION public.coop_activity_group_history_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
    RAISE EXCEPTION 'Activity group history is immutable';
END;
$$;` },
];
const triggers = [
  { table_name: 'coop_activities', name: 'coop_activity_admin_creator_immutable', definition: 'CREATE TRIGGER coop_activity_admin_creator_immutable BEFORE UPDATE ON public.coop_activities FOR EACH ROW EXECUTE FUNCTION public.coop_activity_admin_creator_guard()' },
  { table_name: 'coop_activity_group_history', name: 'coop_activity_group_history_immutable', definition: 'CREATE TRIGGER coop_activity_group_history_immutable BEFORE DELETE OR UPDATE ON public.coop_activity_group_history FOR EACH ROW EXECUTE FUNCTION public.coop_activity_group_history_guard()' },
  { table_name: 'coop_activity_group_history', name: 'coop_activity_group_history_no_truncate', definition: 'CREATE TRIGGER coop_activity_group_history_no_truncate BEFORE TRUNCATE ON public.coop_activity_group_history FOR EACH STATEMENT EXECUTE FUNCTION public.coop_activity_group_history_guard()' },
  { table_name: 'coop_activity_history', name: 'coop_activity_history_no_truncate', definition: 'CREATE TRIGGER coop_activity_history_no_truncate BEFORE TRUNCATE ON public.coop_activity_history FOR EACH STATEMENT EXECUTE FUNCTION public.coop_activity_history_guard()' },
];
module.exports = { constraints, functions, triggers };
