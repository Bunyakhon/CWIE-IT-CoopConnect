const { QueryTypes } = require("sequelize");
const contract = require("../models/f05Mutation.schema");

// Only presentation reads may reuse a positive result. Writes always inspect
// afresh, including the existing final authorization call before commit.
const readCache = new WeakMap();
const READ_CACHE_MS = 5000;
async function f05MutationReady(m, transaction, { cacheForRead = false } = {}) {
  const cached = readCache.get(m.sequelize);
  if (cacheForRead && cached && cached.until > Date.now()) return { ...cached.result };
  readCache.delete(m.sequelize);
  const result = await inspectF05Mutation(m, transaction);
  if (cacheForRead && result.ready) {
    readCache.set(m.sequelize, { result, until: Date.now() + READ_CACHE_MS });
  }
  return { ...result };
}

const normalize = (value) =>
  String(value || "")
    .replace(/public\./g, "")
    .replace(/[\s()]/g, "");

const columns = {
  companies: {
    archived_at: "timestamp with time zone?",
  },

  job_postings: {
    archived_at: "timestamp with time zone?",
  },

  f05_mutation_audits: {
    id: "uuid",
    department_staff_id: "uuid?",
    super_admin_id: "uuid?",
    action: "text",
    target_type: "text",
    target_id: "uuid",
    resource_name: "text",
    before_snapshot: "jsonb",
    after_snapshot: "jsonb",
    reason: "text",
    request_id: "uuid",
    created_at: "timestamp with time zone",
  },

  f05_staff_permissions: {
    department_staff_id: "uuid",
    permissions: "jsonb",
    scope: "text",
    version: "integer",
    granted_by: "uuid",
    updated_at: "timestamp with time zone",
  },
};

async function inspectF05Mutation(m, transaction) {
  const select = (sql, bind = {}) =>
    m.sequelize.query(sql, {
      type: QueryTypes.SELECT,
      bind,
      transaction,
    });

  const unavailable = (code, details = {}) => {
    console.error(
      "[F05 SCHEMA BLOCKED]",
      code,
      JSON.stringify(details, null, 2),
    );

    return {
      ready: false,
      reason: "ระบบลบ/ถอน F05 ยังไม่พร้อม กรุณาให้ผู้ดูแลตรวจสอบ Schema",
    };
  };

  // ==========================================
  // 1. CHECK TABLE COLUMNS
  // ==========================================

  const attrs = await select(`
    SELECT
      c.relname,
      a.attname::text AS attname,
      a.attnotnull,
      format_type(a.atttypid, a.atttypmod) AS type
    FROM pg_attribute a
    JOIN pg_class c
      ON c.oid = a.attrelid
    JOIN pg_namespace n
      ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname IN (
        'companies',
        'job_postings',
        'f05_mutation_audits',
        'f05_staff_permissions'
      )
      AND a.attnum > 0
      AND NOT a.attisdropped
  `);

  for (const [table, fields] of Object.entries(columns)) {
    for (const [field, spec] of Object.entries(fields)) {
      const nullable = spec.endsWith("?");
      const type = spec.replace(/\?$/, "");

      const attr = attrs.find(
        (a) => a.relname === table && a.attname === field,
      );

      if (!attr || attr.type !== type || attr.attnotnull === nullable) {
        return unavailable("COLUMN", {
          table,
          field,
          expectedType: type,
          expectedNullable: nullable,
          actual: attr || null,
        });
      }
    }
  }

  // ==========================================
  // 2. CHECK TABLE RELATIONS
  // ==========================================

  const relations = await select(`
    SELECT
      c.relname,
      c.relrowsecurity,
      c.relkind
    FROM pg_class c
    JOIN pg_namespace n
      ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname IN (
        'companies',
        'job_postings',
        'coop_requests',
        'f05_mutation_audits',
        'f05_staff_permissions'
      )
  `);

  if (
    relations.length !== 5 ||
    relations.some((r) => r.relrowsecurity || r.relkind !== "r")
  ) {
    return unavailable("RELATIONS", {
      expectedCount: 5,
      actual: relations,
    });
  }

  // ==========================================
  // 3. CHECK ADMIN PERMISSIONS
  // ==========================================

  const adminCheck = await select(`
    SELECT
      pg_get_expr(conbin, conrelid) AS expression
    FROM pg_constraint
    WHERE conrelid = 'public.super_admins'::regclass
      AND conname = 'super_admin_permissions_check'
      AND contype = 'c'
      AND convalidated
  `);

  const expression = adminCheck[0]?.expression;

  const allowed = expression?.match(/permissions\s*<@\s*'([^']+)'::jsonb/);

  let adminPermissions;

  try {
    adminPermissions = allowed && JSON.parse(allowed[1]);
  } catch (error) {
    return unavailable("ADMIN_ALLOWLIST_PARSE", {
      expression,
      error: error.message,
    });
  }

  const { ALL_PERMISSIONS, BOOTSTRAP_PERMISSIONS } = require("./superAdmin.policy");
  // F05 must work before and after the separate Final capability CHECK update.
  // Require the exact pre-Final or current set, never a partial or arbitrary set.
  const expectedPermissions = [BOOTSTRAP_PERMISSIONS, ALL_PERMISSIONS];

  if (
    !Array.isArray(adminPermissions) ||
    !expectedPermissions.some(keys => adminPermissions.length === keys.length &&
      new Set(adminPermissions).size === keys.length && keys.every(key => adminPermissions.includes(key)))
  ) {
    return unavailable("ADMIN_ALLOWLIST", {
      expected: expectedPermissions,
      actual: adminPermissions,
    });
  }

  const shape = normalize(
    expression.replace(allowed[0], "permissions <@ '__ALLOWLIST__'::jsonb"),
  ).replace(/::text/g, "");

  const expectedShape =
    "jsonb_typeofpermissions='array'ANDpermissions<@'__ALLOWLIST__'::jsonbANDsession_version>=0ANDemail=lowerbtrimemail";

  if (shape !== expectedShape) {
    return unavailable("ADMIN_CHECK_SHAPE", {
      expected: expectedShape,
      actual: shape,
    });
  }

  // ==========================================
  // 4. CHECK DATABASE CONSTRAINTS
  // ==========================================

  const constraints = await select(`
    SELECT
      c.relname,
      k.conname,
      k.contype,
      k.convalidated,
      k.condeferrable,
      k.confdeltype,
      k.confupdtype,
      target.relname AS target_table,
      target_ns.nspname AS target_schema,
      ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY v(num, pos)
        JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=v.num ORDER BY v.pos) AS fields,
      ARRAY(SELECT a.attname::text FROM unnest(k.confkey) WITH ORDINALITY v(num, pos)
        JOIN pg_attribute a ON a.attrelid=k.confrelid AND a.attnum=v.num ORDER BY v.pos) AS target_fields,
      pg_get_expr(
        k.conbin,
        k.conrelid
      ) AS expression,
      pg_get_constraintdef(
        k.oid,
        true
      ) AS definition
    FROM pg_constraint k
    JOIN pg_class c
      ON c.oid = k.conrelid
    JOIN pg_namespace n
      ON n.oid = c.relnamespace
    LEFT JOIN pg_class target ON target.oid = k.confrelid
    LEFT JOIN pg_namespace target_ns ON target_ns.oid = target.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname IN (
        'f05_mutation_audits',
        'f05_staff_permissions',
        'coop_requests'
      )
  `);

  for (const [table, checks] of Object.entries(contract.checks)) {
    for (const [name, expectedExpression] of Object.entries(checks)) {
      const actual = constraints.find(
        (c) => c.relname === table && c.conname === name && c.contype === "c",
      );

      if (
        !actual ||
        !actual.convalidated ||
        normalize(actual.expression) !== normalize(expectedExpression)
      ) {
        return unavailable("CHECK_CONSTRAINT", {
          table,
          name,
          expected: expectedExpression,
          actual: actual || null,
        });
      }
    }
  }

  // ==========================================
  // 5. CHECK FOREIGN KEYS
  // ==========================================

  const refs = [
    ...contract.references,

    {
      table: "coop_requests",
      field: "company_id",
      target: "companies",
    },

    {
      table: "coop_requests",
      field: "job_posting_id",
      target: "job_postings",
    },
  ];

  for (const ref of refs) {
    const definition =
      `FOREIGN KEY (${ref.field}) ` +
      `REFERENCES ${ref.target}(id) ` +
      `ON UPDATE CASCADE ON DELETE RESTRICT`;

    const exists = constraints.some(
      (c) =>
        c.relname === ref.table &&
        c.contype === "f" &&
        c.convalidated &&
        !c.condeferrable &&
        c.confupdtype === "c" && c.confdeltype === "r" &&
        c.target_schema === "public" && c.target_table === ref.target &&
        Array.isArray(c.fields) && c.fields.length === 1 && c.fields[0] === ref.field &&
        Array.isArray(c.target_fields) && c.target_fields.length === 1 && c.target_fields[0] === "id",
    );

    if (!exists) {
      return unavailable("FOREIGN_KEY", {
        table: ref.table,
        field: ref.field,
        expected: definition,
        actual: constraints
          .filter((c) => c.relname === ref.table && c.contype === "f")
          .map((c) => c.definition),
      });
    }
  }

  // ==========================================
  // 6. CHECK PRIMARY KEYS
  // ==========================================

  for (const [table, key] of [
    ["f05_mutation_audits", "id"],
    ["f05_staff_permissions", "department_staff_id"],
  ]) {
    const expected = `PRIMARY KEY (${key})`;

    const exists = constraints.some(
      (c) =>
        c.relname === table &&
        c.contype === "p" &&
        c.convalidated &&
        Array.isArray(c.fields) && c.fields.length === 1 && c.fields[0] === key,
    );

    if (!exists) {
      return unavailable("PRIMARY_KEY", {
        table,
        expected,
        actual: constraints.filter(
          (c) => c.relname === table && c.contype === "p",
        ),
      });
    }
  }

  // ==========================================
  // 7. CHECK UNIQUE INDEX
  // ==========================================

  const indexes = await select(`
    SELECT
      c.relname,
      i.indisunique,
      i.indisvalid,
      i.indisready,
      pg_get_expr(
        i.indpred,
        i.indrelid
      ) AS predicate,

      ARRAY(
        SELECT a.attname::text
        FROM unnest(i.indkey)
          WITH ORDINALITY v(num, pos)
        JOIN pg_attribute a
          ON a.attrelid = i.indrelid
          AND a.attnum = v.num
        ORDER BY v.pos
      ) AS fields

    FROM pg_index i
    JOIN pg_class c
      ON c.oid = i.indrelid
    WHERE i.indrelid =
      'public.f05_mutation_audits'::regclass
  `);

  const validIndex = indexes.some(
    (i) =>
      i.indisunique &&
      i.indisvalid &&
      i.indisready &&
      !i.predicate &&
      Array.isArray(i.fields) && i.fields.length === 1 && i.fields[0] === "request_id",
  );

  if (!validIndex) {
    return unavailable("UNIQUE_INDEX", {
      expected: ["request_id"],
      actual: indexes,
    });
  }

  // ==========================================
  // 8. CHECK DATABASE FUNCTIONS
  // ==========================================

  const functions = await select(`
    SELECT
      p.proname,
      p.prosrc,
      p.prosecdef,
      p.proconfig,
      l.lanname
    FROM pg_proc p
    JOIN pg_namespace n
      ON n.oid = p.pronamespace
    JOIN pg_language l
      ON l.oid = p.prolang
    WHERE n.nspname = 'public'
      AND p.proname = ANY($function_names::text[])
      AND p.pronargs = 0
      AND p.prorettype = 'trigger'::regtype
  `, { function_names: contract.functions.map(f => f.name) });

  for (const f of contract.functions) {
    const actual = functions.find((p) => p.proname === f.name);

    if (!actual) {
      return unavailable("FUNCTION_MISSING", {
        function: f.name,
      });
    }

    const normalizeBody = (body) =>
      String(body || "")
        .replace(/\r\n/g, "\n")
        .trim();

    const bodyMatch = normalizeBody(actual.prosrc) === normalizeBody(f.body);

    const searchPathMatch = actual.proconfig?.some(
      (value) => normalize(value) === "search_path=pg_catalog,public",
    );

    if (
      !bodyMatch ||
      actual.prosecdef ||
      actual.lanname !== "plpgsql" ||
      !searchPathMatch
    ) {
      return unavailable("TRIGGER_FUNCTION", {
        function: f.name,
        bodyMatch,
        securityDefiner: actual.prosecdef,
        language: actual.lanname,
        searchPathMatch,
        actualConfig: actual.proconfig,
        expectedBodyLength: f.body.trim().length,
        actualBodyLength: actual.prosrc.trim().length,
      });
    }
  }

  // ==========================================
  // 9. CHECK DATABASE TRIGGERS
  // ==========================================

  const triggers = await select(`
    SELECT
      c.relname,
      t.tgname,
      t.tgtype,
      t.tgenabled,
      p.proname,
      nf.nspname AS function_schema
    FROM pg_trigger t
    JOIN pg_class c
      ON c.oid = t.tgrelid
    JOIN pg_namespace n
      ON n.oid = c.relnamespace
    JOIN pg_proc p
      ON p.oid = t.tgfoid
    JOIN pg_namespace nf
      ON nf.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND NOT t.tgisinternal
      AND c.relname IN (
        'companies',
        'job_postings',
        'f05_mutation_audits'
      )
  `);

  for (const expected of contract.triggers) {
    const exists = triggers.some(
      (t) =>
        t.relname === expected.table_name &&
        t.tgname === expected.name &&
        Number(t.tgtype) === expected.type &&
        ["O", "A"].includes(t.tgenabled) &&
        t.proname === expected.fn &&
        t.function_schema === "public",
    );

    if (!exists) {
      return unavailable("TRIGGER", {
        expected,
        actual: triggers.filter((t) => t.relname === expected.table_name),
      });
    }
  }

  // ==========================================
  // ALL CHECKS PASSED
  // ==========================================

  return {
    ready: true,
    reason: null,
  };
}

module.exports = {
  f05MutationReady,
};
