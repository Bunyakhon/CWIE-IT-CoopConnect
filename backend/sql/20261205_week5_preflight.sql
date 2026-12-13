-- Week 5 proposal; user runs manually. SELECT/catalog only, no backup or data export.
BEGIN READ ONLY;
DO $$ BEGIN
 IF current_database()<>'intern_system' OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999 THEN RAISE EXCEPTION 'Expected PostgreSQL 16 intern_system'; END IF;
 IF to_regclass('public.coop_project_advisor_requests') IS NULL OR to_regclass('public.coop_academic_periods') IS NULL OR to_regclass('public.super_admins') IS NULL THEN RAISE EXCEPTION 'Required existing schema is missing'; END IF;
 IF to_regclass('public.coop_chairman_assignments') IS NOT NULL OR to_regclass('public.coop_advising_history') IS NOT NULL OR EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='students' AND column_name='supervisor_teacher_id') THEN RAISE EXCEPTION 'Week 5 already applied or partial schema exists; review manually'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE c.oid=to_regclass('public.project_advisor_one_current_per_student') AND i.indrelid='public.coop_project_advisor_requests'::regclass AND i.indisunique AND i.indisvalid AND i.indnkeyatts=1 AND (SELECT a.attname::text FROM pg_attribute a WHERE a.attrelid=i.indrelid AND a.attnum=i.indkey[0])='student_id') THEN RAISE EXCEPTION 'Existing request uniqueness contract needs review'; END IF;
 IF (SELECT count(*) FROM pg_constraint WHERE conrelid='public.coop_project_advisor_requests'::regclass AND conname IN ('project_advisor_request_state_check','project_advisor_request_time_check'))<>2 THEN RAISE EXCEPTION 'Existing request checks need review'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.super_admins'::regclass AND conname='super_admin_permissions_check' AND contype='c') THEN RAISE EXCEPTION 'Admin permission contract is missing'; END IF;
END $$;
SELECT status,count(*) FROM public.coop_project_advisor_requests GROUP BY status;
SELECT count(*) AS legacy_requests_without_period FROM public.coop_project_advisor_requests WHERE academic_period_id IS NULL;
SELECT c.relname AS table_name,k.conname,pg_get_constraintdef(k.oid) AS definition FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid WHERE k.conrelid IN ('public.coop_project_advisor_requests'::regclass,'public.students'::regclass,'public.super_admins'::regclass) AND (k.contype='f' OR k.conname IN ('project_advisor_request_state_check','project_advisor_request_time_check','super_admin_permissions_check')) ORDER BY 1,2;
SELECT pg_get_indexdef(to_regclass('public.project_advisor_one_current_per_student')) AS current_request_unique_index;
ROLLBACK;
