// F05 integrity: native FKs own deletion; audit history stays append-only.
module.exports = {
  "checks": {
    "f05_mutation_audits": {
      "f05_audit_actor_check": "num_nonnulls(department_staff_id, super_admin_id) = 1",
      "f05_audit_action_check": "action = ANY (ARRAY['COMPANY_CREATE'::text, 'COMPANY_UPDATE'::text, 'COMPANY_DELETE'::text, 'JOB_POSTING_CREATE'::text, 'JOB_POSTING_UPDATE'::text, 'JOB_POSTING_PUBLISH'::text, 'JOB_POSTING_DELETE'::text, 'JOB_POSTING_WITHDRAW'::text])",
      "f05_audit_target_check": "(action = ANY (ARRAY['COMPANY_CREATE'::text, 'COMPANY_UPDATE'::text, 'COMPANY_DELETE'::text]) AND target_type = 'company'::text) OR (action = ANY (ARRAY['JOB_POSTING_CREATE'::text, 'JOB_POSTING_UPDATE'::text, 'JOB_POSTING_PUBLISH'::text, 'JOB_POSTING_DELETE'::text, 'JOB_POSTING_WITHDRAW'::text]) AND target_type = 'job_posting'::text)",
      "f05_audit_text_check": "char_length(btrim(resource_name)) > 0 AND char_length(resource_name) <= 255 AND char_length(btrim(reason)) > 0 AND char_length(reason) <= 2000",
      "f05_audit_snapshot_check": "jsonb_typeof(before_snapshot) = 'object'::text AND jsonb_typeof(after_snapshot) = 'object'::text"
    },
    "f05_staff_permissions": {
      "f05_staff_scope_check": "scope = 'directory'::text AND version > 0",
      "f05_staff_permissions_check": "jsonb_typeof(permissions) = 'array'::text AND permissions <@ '[\"companies.delete\",\"job-postings.delete\",\"job-postings.withdraw\"]'::jsonb"
    }
  },
  "references": [
    {
      "table": "f05_mutation_audits",
      "field": "department_staff_id",
      "target": "department_staffs",
      "key": "id",
      "onDelete": "RESTRICT",
      "onUpdate": "CASCADE"
    },
    {
      "table": "f05_mutation_audits",
      "field": "super_admin_id",
      "target": "super_admins",
      "key": "id",
      "onDelete": "RESTRICT",
      "onUpdate": "CASCADE"
    },
    {
      "table": "f05_staff_permissions",
      "field": "department_staff_id",
      "target": "department_staffs",
      "key": "id",
      "onDelete": "RESTRICT",
      "onUpdate": "CASCADE"
    },
    {
      "table": "f05_staff_permissions",
      "field": "granted_by",
      "target": "super_admins",
      "key": "id",
      "onDelete": "RESTRICT",
      "onUpdate": "CASCADE"
    }
  ],
  "indexes": [
    {
      "table_name": "f05_mutation_audits",
      "name": "f05_audit_target_idx",
      "fields": [
        "target_type",
        "target_id",
        "created_at"
      ],
      "unique": false
    },
    {
      "table_name": "f05_mutation_audits",
      "name": "f05_audit_request_unique",
      "fields": [
        "request_id"
      ],
      "unique": true
    }
  ],
  "functions": [
    {
      "name": "f05_audit_immutable",
      "body": "BEGIN RAISE EXCEPTION 'F05 mutation audit is append-only' USING ERRCODE='23514'; END;"
    }
  ],
  "triggers": [
    {
      "table_name": "f05_mutation_audits",
      "name": "f05_audit_immutable_rows",
      "fn": "f05_audit_immutable",
      "type": 27,
      "definition": "CREATE TRIGGER f05_audit_immutable_rows BEFORE UPDATE OR DELETE ON public.f05_mutation_audits FOR EACH ROW EXECUTE FUNCTION public.f05_audit_immutable()"
    },
    {
      "table_name": "f05_mutation_audits",
      "name": "f05_audit_immutable_truncate",
      "fn": "f05_audit_immutable",
      "type": 34,
      "definition": "CREATE TRIGGER f05_audit_immutable_truncate BEFORE TRUNCATE ON public.f05_mutation_audits FOR EACH STATEMENT EXECUTE FUNCTION public.f05_audit_immutable()"
    }
  ]
};
// Bodies are the source of truth for installation and runtime audit readiness.
for (const f of module.exports.functions) f.definition = `CREATE OR REPLACE FUNCTION public.${f.name}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $f05$ ${f.body} $f05$`;
