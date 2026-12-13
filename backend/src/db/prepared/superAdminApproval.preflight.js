// PREPARED / NOT EXECUTED. Query/assessment library, no connection or executor.
// Never import models/index, initialize, app or a migration runner here.
const { createHash } = require('node:crypto');
const { DataTypes } = require('sequelize');
const { defaultValueSchemable } = require('sequelize/lib/utils');
const integrity = require('../postgresIntegrity');
const contract = require('./superAdminApproval.contract');
const { POLICY_STATUS } = require('../../services/superAdminApproval.policy');
const q = name => '"' + name.replaceAll('"', '""') + '"';
const literal = value => "'" + value.replaceAll("'", "''") + "'";
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const type = value => typeof value === 'string' ? value.toLowerCase().replace(/character varying/g, 'varchar').replace(/character\(/g, 'char(')
  .replace(/decimal/g, 'numeric').replace(/\s+/g, '') : null;
const text = value => typeof value === 'string' ? value.trim() : null;
const actions = { 'NO ACTION': 'a', RESTRICT: 'r', CASCADE: 'c', 'SET NULL': 'n', 'SET DEFAULT': 'd' };
const SCOPE = Object.freeze(['coop_request_reviews', 'coop_requests', 'students', 'teachers', 'department_staffs',
  'super_admins', 'admin_audit_logs', 'admin_account_controls', 'google_identities', 'companies',
  'coop_documents', 'coop_document_revisions', 'company_responses', 'company_response_history',
  'coop_request_delivery_methods', 'coop_request_prerequisite_courses', 'coop_request_academic_states', 'coop_request_academic_history']);
const ADDED = Object.freeze(['super_admin_id', 'review_stage', 'operation_id', 'command_sha256']);
function identityQueries() {
  return {
    identity: `SELECT pg_catalog.current_database() AS database, pg_catalog.current_setting('server_version_num')::int AS version_num,
      (SELECT oid::text FROM pg_catalog.pg_database WHERE datname=pg_catalog.current_database()) AS database_oid,
      pg_catalog.current_schemas(true)::text[] AS effective_path,
      pg_catalog.inet_server_addr()::text AS server_address, pg_catalog.inet_server_port() AS server_port,
      pg_catalog.pg_is_in_recovery() AS recovery, pg_catalog.current_setting('transaction_read_only') AS read_only,
      pg_catalog.current_setting('transaction_isolation') AS isolation, pg_catalog.current_setting('session_replication_role') AS replication_role,
      pg_catalog.current_setting('TimeZone') AS timezone, pg_catalog.current_setting('DateStyle') AS datestyle,
      pg_catalog.current_setting('extra_float_digits') AS extra_float_digits, pg_catalog.current_setting('server_encoding') AS encoding,
      pg_catalog.txid_current_snapshot()::text AS snapshot`,
    server: 'SELECT system_identifier::text FROM pg_catalog.pg_control_system()',
  };
}
function registeredModels(models) {
  const all = Object.values(models).filter(model => model?.rawAttributes && typeof model.tableName === 'string');
  if (!all.length || new Set(all.map(model => model.tableName)).size !== all.length) throw Error('Registered source models required');
  for (const name of SCOPE) if (!all.some(model => model.tableName === name)) throw Error('Missing source model: ' + name);
  return all;
}
function parseForeignKey(item) {
  const found = /^FOREIGN KEY \(([^)]+)\) REFERENCES (?:public\.)?(\w+)\(([^)]+)\)(.*)$/.exec(item.definition);
  if (!found) throw Error('Unsupported source FK: ' + item.name);
  const action = kind => actions[new RegExp('ON ' + kind + ' (NO ACTION|RESTRICT|CASCADE|SET NULL|SET DEFAULT)').exec(found[4])?.[1] || 'NO ACTION'];
  return { table: item.table_name, fields: found[1].split(',').map(v => v.trim()), target: found[2],
    target_fields: found[3].split(',').map(v => v.trim()), update_action: action('UPDATE'), delete_action: action('DELETE') };
}
function parseTrigger(item) {
  const found = /^CREATE TRIGGER (\w+) BEFORE ([A-Z ]+) ON (?:public\.)?(\w+) FOR EACH (ROW|STATEMENT) EXECUTE FUNCTION (?:public\.)?(\w+)\(\)$/.exec(item.definition);
  if (!found) throw Error('Unsupported source trigger: ' + item.name);
  const bits = { INSERT: 4, DELETE: 8, UPDATE: 16, TRUNCATE: 32 };
  return { table: item.table_name, name: item.name, function_name: found[5],
    trigger_type: 2 + (found[4] === 'ROW' ? 1 : 0) + found[2].split(' OR ').reduce((sum, op) => sum + bits[op], 0) };
}
function sourceFunction(item) {
  const body = /AS\s+(\$[a-zA-Z_0-9]*\$)([\s\S]*?)\1/i.exec(item.definition)?.[2];
  if (body === undefined) throw Error('Unsupported source function: ' + item.name);
  return { name: item.name, body: body.trim() };
}

function buildPreflightPlan(models, { phase = 'legacy' } = {}) {
  if (!['legacy', 'expanded'].includes(phase)) throw Error('Explicit legacy/expanded phase required');
  const all = registeredModels(models), scoped = all.filter(model => SCOPE.includes(model.tableName));
  const generator = scoped[0].sequelize.getQueryInterface().queryGenerator;
  const columns = [], primaryKeys = [], indexes = [], foreignKeys = [];
  for (const model of all) {
    for (const attr of Object.values(model.rawAttributes)) if (attr.references) {
      const target = attr.references.model.tableName || attr.references.model;
      if (typeof target !== 'string') throw Error('Unsupported source FK target');
      foreignKeys.push({ table: model.tableName, fields: [attr.field], target, target_fields: [attr.references.key],
        delete_action: actions[attr.onDelete || 'NO ACTION'], update_action: actions[attr.onUpdate || 'NO ACTION'] });
    }
    if (!SCOPE.includes(model.tableName)) continue;
    const attrs = Object.values(model.rawAttributes).filter(attr => attr.type.key !== 'VIRTUAL');
    if (model.tableName === 'coop_request_reviews' && attrs.some(attr => ADDED.includes(attr.field))) {
      throw Error('Use the frozen legacy source model set; do not infer baseline from upgraded active models');
    }
    for (const attr of attrs) columns.push({ table: model.tableName, name: attr.field, type: attr.type.toSql(),
      enum_values: attr.type.key === 'ENUM' ? attr.values || attr.type.values : [],
      not_null: attr.primaryKey === true || attr.allowNull === false,
      default_sql: attr.defaultValue != null && defaultValueSchemable(attr.defaultValue) ? generator.escape(attr.defaultValue, attr) : null });
    primaryKeys.push({ table: model.tableName, fields: attrs.filter(attr => attr.primaryKey).map(attr => attr.field) });
    for (const attr of attrs.filter(attr => attr.unique === true)) indexes.push({ table: model.tableName, fields: [attr.field], unique: true, predicate: null });
    for (const key of Object.values(model.uniqueKeys || {})) {
      if (!key.fields?.every(field => typeof field === 'string')) throw Error('Unsupported source unique key');
      indexes.push({ table: model.tableName, fields: key.fields, unique: true, predicate: null });
    }
    for (const index of model._indexes || []) {
      if (!index.fields.every(field => typeof field === 'string')) throw Error('Unsupported expression source index');
      indexes.push({ table: model.tableName, name: index.name, fields: index.fields, unique: !!index.unique,
        predicate: index.where ? generator.whereQuery(index.where).replace(/^WHERE\s+/i, '').trim() : null });
    }
  }
  foreignKeys.push(...integrity.constraints.filter(item => item.type === 'f').map(parseForeignKey));
  if (phase === 'expanded') {
    for (const [name, attr] of Object.entries(contract.reviewAttributes(DataTypes))) columns.push({ table: 'coop_request_reviews', name,
      type: (typeof attr.type === 'function' ? new attr.type() : attr.type).toSql(), not_null: false, default_sql: null, enum_values: [] });
    foreignKeys.push(parseForeignKey({ table_name: 'coop_request_reviews', ...contract.proposedConstraints[0] }));
    indexes.push(...contract.proposedIndexes.map(index => ({ table: 'coop_request_reviews', ...index })));
  }
  const checks = integrity.constraints.filter(item => item.type === 'c' && SCOPE.includes(item.table_name))
    .map(item => ({ table: item.table_name, name: item.name, definition: item.definition }));
  if (phase === 'expanded') for (const check of contract.proposedConstraints.slice(1)) {
    const existing = checks.find(item => item.table === 'coop_request_reviews' && item.name === check.name);
    if (!existing) throw Error('Missing legacy CHECK');
    existing.definition = check.definition;
  }
  const triggers = integrity.triggers.filter(item => SCOPE.includes(item.table_name)).map(parseTrigger);
  if (phase === 'expanded') triggers.push(...contract.proposedHistoryGuards.triggers.map(item => parseTrigger({ table_name: 'coop_request_reviews', ...item })));
  const functionNames = new Set(triggers.map(item => item.function_name));
  const functions = [...integrity.functions, ...(phase === 'expanded' ? contract.proposedHistoryGuards.functions : [])]
    .filter(item => functionNames.has(item.name)).map(sourceFunction);
  const fks = foreignKeys.filter(item => SCOPE.includes(item.table) || SCOPE.includes(item.target));
  const expected = { phase, tables: [...SCOPE], columns, primaryKeys, foreignKeys: fks, checks, indexes, triggers, functions };
  const tables = SCOPE.map(literal).join(','), names = [...new Set([...functionNames, 'coop_reviews_history_guard'])].map(literal).join(',');
  const queries = {
    ...identityQueries(),
    tables: `SELECT c.relname AS name, c.relkind, c.relrowsecurity, c.relforcerowsecurity, c.relispartition, c.relhassubclass,
      EXISTS(SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid) AS inherited,
      EXISTS(SELECT 1 FROM pg_catalog.pg_rewrite r WHERE r.ev_class=c.oid) AS rules
      FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN (${tables}) ORDER BY c.relname`,
    globalSafety: `SELECT count(*)::text AS invalid FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p','f') AND (c.relkind<>'r' OR c.relrowsecurity OR c.relforcerowsecurity
        OR c.relispartition OR c.relhassubclass OR EXISTS(SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid)
        OR EXISTS(SELECT 1 FROM pg_catalog.pg_rewrite r WHERE r.ev_class=c.oid))`,
    columns: `SELECT c.relname AS table, a.attname AS name, pg_catalog.format_type(a.atttypid,a.atttypmod) AS type, a.attnotnull AS not_null,
      a.attidentity AS identity, a.attgenerated AS generated, a.attcollation=t.typcollation AS default_collation,
      pg_catalog.pg_get_expr(d.adbin,d.adrelid) AS default_sql,
      ARRAY(SELECT e.enumlabel::text FROM pg_catalog.pg_enum e WHERE e.enumtypid=a.atttypid ORDER BY e.enumsortorder) AS enum_values
      FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid=a.attrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_catalog.pg_type t ON t.oid=a.atttypid LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
      WHERE n.nspname='public' AND c.relname IN (${tables}) AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum`,
    constraints: `SELECT n.nspname AS schema, c.relname AS table, k.conname AS name, k.contype AS type, k.convalidated AS validated,
      k.condeferrable AS deferrable, k.condeferred AS deferred, k.confmatchtype AS match_type,
      rn.nspname AS target_schema, rc.relname AS target, k.confdeltype AS delete_action, k.confupdtype AS update_action,
      ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY x(num,ord) JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum=x.num ORDER BY x.ord) AS fields,
      ARRAY(SELECT a.attname::text FROM unnest(k.confkey) WITH ORDINALITY x(num,ord) JOIN pg_catalog.pg_attribute a ON a.attrelid=rc.oid AND a.attnum=x.num ORDER BY x.ord) AS target_fields,
      pg_catalog.pg_get_constraintdef(k.oid) AS definition FROM pg_catalog.pg_constraint k
      JOIN pg_catalog.pg_class c ON c.oid=k.conrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      LEFT JOIN pg_catalog.pg_class rc ON rc.oid=k.confrelid LEFT JOIN pg_catalog.pg_namespace rn ON rn.oid=rc.relnamespace
      WHERE (n.nspname='public' AND c.relname IN (${tables})) OR (rn.nspname='public' AND rc.relname IN (${tables})) ORDER BY n.nspname,c.relname,k.conname`,
    indexes: `SELECT c.relname AS table, ic.relname AS name, i.indisprimary AS primary, i.indisunique AS unique, i.indisvalid AS valid, i.indisready AS ready, i.indimmediate AS immediate,
      i.indnullsnotdistinct AS nulls_not_distinct, i.indnkeyatts AS key_count, i.indnatts AS total_count, am.amname AS method,
      pg_catalog.pg_get_expr(i.indpred,i.indrelid) AS predicate, pg_catalog.pg_get_expr(i.indexprs,i.indrelid) AS expressions,
      ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY x(num,ord) LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum=x.num ORDER BY x.ord) AS fields,
      NOT EXISTS(SELECT 1 FROM unnest(i.indoption) v WHERE v<>0) AS default_order,
      NOT EXISTS(SELECT 1 FROM unnest(i.indclass) v JOIN pg_catalog.pg_opclass op ON op.oid=v WHERE NOT op.opcdefault) AS default_ops,
      NOT EXISTS(SELECT 1 FROM unnest(i.indkey,i.indcollation) x(num,coll) JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum=x.num WHERE x.coll<>a.attcollation) AS default_collation
      FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_catalog.pg_class ic ON ic.oid=i.indexrelid JOIN pg_catalog.pg_am am ON am.oid=ic.relam
      WHERE n.nspname='public' AND c.relname IN (${tables}) ORDER BY c.relname,ic.relname`,
    triggers: `SELECT c.relname AS table, g.tgname AS name, g.tgtype::int AS trigger_type, g.tgenabled AS enabled,
      g.tgisinternal AS internal, g.tgconstraint::text AS constraint_oid, g.tgnargs AS args, g.tgattr::text AS columns,
      pg_catalog.pg_get_expr(g.tgqual,g.tgrelid) AS condition, pn.nspname AS function_schema, p.proname AS function_name
      FROM pg_catalog.pg_trigger g JOIN pg_catalog.pg_class c ON c.oid=g.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_catalog.pg_proc p ON p.oid=g.tgfoid JOIN pg_catalog.pg_namespace pn ON pn.oid=p.pronamespace
      WHERE n.nspname='public' AND c.relname IN (${tables}) ORDER BY c.relname,g.tgname`,
    functions: `SELECT p.proname AS name, p.prosrc AS body, p.pronargs AS args, p.prorettype='pg_catalog.trigger'::regtype AS returns_trigger,
      l.lanname AS language, p.prosecdef AS security_definer, p.proconfig AS config, p.provolatile AS volatility, p.proisstrict AS strict,
      p.proleakproof AS leakproof, p.prokind AS kind, p.proparallel AS parallel, p.proretset AS returns_set,
      p.pronargdefaults AS argument_defaults, p.prosupport::oid::text AS support FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      JOIN pg_catalog.pg_language l ON l.oid=p.prolang WHERE n.nspname='public' AND p.proname IN (${names}) ORDER BY p.proname,p.oid`,
    dependencies: `SELECT d.classid::regclass::text AS class, d.objid::text AS object, d.objsubid AS subobject, d.deptype AS dependency_type,
      pg_catalog.pg_describe_object(d.classid,d.objid,d.objsubid) AS description, d.refobjid::text AS reference, d.refobjsubid AS reference_column
      FROM pg_catalog.pg_depend d WHERE (d.refclassid='pg_catalog.pg_class'::regclass AND d.refobjid IN
        (SELECT c.oid FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN (${tables})))
      OR (d.refclassid='pg_catalog.pg_proc'::regclass AND d.refobjid IN
        (SELECT p.oid FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN (${names})))
      ORDER BY d.classid,d.objid,d.objsubid,d.refobjid,d.refobjsubid,d.deptype`,
    security: `SELECT 'relation' AS kind, c.oid::text AS object, c.relowner::text AS owner, c.relacl::text AS acl FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN (${tables})
      UNION ALL SELECT 'function',p.oid::text,p.proowner::text,p.proacl::text FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname IN (${names}) ORDER BY kind,object`,
    eventTriggers: "SELECT evtname AS name FROM pg_catalog.pg_event_trigger WHERE evtenabled<>'D' ORDER BY evtname",
  };
  const scans = [];
  for (const check of checks) {
    const parsed = /^CHECK\s*\(([\s\S]*)\)(?:\s+NOT VALID)?$/.exec(check.definition);
    if (!parsed) throw Error('Unsupported source CHECK');
    scans.push({ key: 'check:' + check.table + ':' + check.name,
      sql: `SELECT count(*) FILTER (WHERE (${parsed[1]}) IS FALSE)::text AS invalid FROM public.${q(check.table)}` });
  }
  for (const [number, fk] of fks.entries()) scans.push({ key: 'fk:' + number,
    sql: `SELECT count(*)::text AS invalid FROM public.${q(fk.table)} c WHERE ${fk.fields.map(f => `c.${q(f)} IS NOT NULL`).join(' AND ')}
      AND NOT EXISTS(SELECT 1 FROM public.${q(fk.target)} p WHERE ${fk.fields.map((f, i) => `c.${q(f)}=p.${q(fk.target_fields[i])}`).join(' AND ')})` });
  return { format: 1, phase, expected, contractDigest: hash(expected), queryDigest: hash({ queries, scans }), queries, scans,
    notExecuted: true, activation: 'CLOSED', externalChecks: ['operator target confirmation', 'scope storage and explicit grants',
      'backup restorability', 'application/document authority enforcement', 'Owner execution and activation authorization'] };
}

function assessPreflight(plan, evidence = {}, target = {}) {
  const results = [], add = (item, status, detail) => results.push({ item, status, ...(detail ? { detail } : {}) });
  const fail = (item, condition) => add(item, condition ? 'PASS' : 'FAIL');
  const rows = key => Array.isArray(evidence[key]) && evidence[key].every(row => row && typeof row === 'object' && !Array.isArray(row)) ? evidence[key] : null;
  const required = ['identity', 'server', 'tables', 'globalSafety', 'columns', 'constraints', 'indexes', 'triggers', 'functions', 'dependencies', 'security', 'eventTriggers'];
  for (const key of required) if (!rows(key)) add(key, 'NOT VERIFIED', 'Evidence missing or query failed');
  const expected = plan.expected, identity = rows('identity')?.[0];
  fail('source contract fingerprint', hash(expected) === plan.contractDigest);
  fail('query contract fingerprint', hash({ queries: plan.queries, scans: plan.scans }) === plan.queryDigest);
  for (const key of ['identity', 'server']) if (rows(key) && rows(key).length !== 1) add(key + ' cardinality', 'NOT VERIFIED');
  const safety = rows('globalSafety');
  add('public relation safety', safety?.length === 1 && typeof safety[0].invalid === 'string' && /^\d+$/.test(safety[0].invalid)
    ? (BigInt(safety[0].invalid) === 0n ? 'PASS' : 'FAIL') : 'NOT VERIFIED');
  if (identity) {
    fail('PostgreSQL16/database/read-only snapshot', identity.database === 'intern_system' && Math.floor(Number(identity.version_num) / 10000) === 16
      && identity.read_only === 'on' && identity.isolation === 'repeatable read' && identity.replication_role === 'origin' && identity.recovery === false);
    fail('trusted schema search path', same(identity.effective_path, ['pg_catalog', 'public']));
    if (!target.systemIdentifier || !target.databaseOid || !Object.hasOwn(target, 'serverAddress') || !Object.hasOwn(target, 'serverPort')) add('operator target identity', 'NOT VERIFIED');
    else fail('operator target identity', rows('server')?.[0]?.system_identifier === target.systemIdentifier
      && identity.database_oid === target.databaseOid && identity.server_address === target.serverAddress && identity.server_port === target.serverPort);
  }
  const tables = rows('tables');
  if (tables) for (const table of expected.tables) {
    const found = tables.filter(row => row.name === table);
    fail('table:' + table, found.length === 1 && found[0].relkind === 'r' && found[0].relrowsecurity === false && found[0].relforcerowsecurity === false
      && found[0].relispartition === false && found[0].relhassubclass === false && found[0].inherited === false && found[0].rules === false);
  }
  const columns = rows('columns');
  if (columns) {
    fail('column inventory', same(columns.map(row => row.table + '.' + row.name).sort(), expected.columns.map(row => row.table + '.' + row.name).sort()));
    for (const wanted of expected.columns) {
      const actual = columns.find(row => row.table === wanted.table && row.name === wanted.name);
      if (!actual) continue;
      fail('column:' + wanted.table + '.' + wanted.name, (wanted.enum_values?.length ? same(actual.enum_values, wanted.enum_values) : type(actual.type) === type(wanted.type))
        && actual.not_null === wanted.not_null && actual.identity === '' && actual.generated === '' && actual.default_collation === true);
      add('default:' + wanted.table + '.' + wanted.name, (actual.default_sql === null || typeof actual.default_sql === 'string')
        && text(actual.default_sql) === text(wanted.default_sql) ? 'PASS' : 'NOT VERIFIED', 'Exact default text comparison; differences require review');
    }
  }
  const constraints = rows('constraints');
  if (constraints) {
    for (const pk of expected.primaryKeys) fail('PK:' + pk.table, constraints.filter(row => row.table === pk.table && row.type === 'p').length === 1
      && constraints.some(row => row.schema === 'public' && row.table === pk.table && row.type === 'p' && same(row.fields, pk.fields) && row.deferrable === false));
    const signature = row => JSON.stringify([row.table, row.fields, row.target, row.target_fields, row.delete_action, row.update_action]);
    const actualFks = constraints.filter(row => row.type === 'f');
    fail('FK inventory and actions', same(actualFks.map(signature).sort(), expected.foreignKeys.map(signature).sort())
      && actualFks.every(row => row.schema === 'public' && row.target_schema === 'public' && row.validated === true && row.deferrable === false && row.match_type === 's'));
    const actualChecks = constraints.filter(row => row.type === 'c' && expected.tables.includes(row.table));
    fail('CHECK inventory', same(actualChecks.map(row => row.table + '.' + row.name).sort(), expected.checks.map(row => row.table + '.' + row.name).sort()));
    for (const check of expected.checks) {
      const actual = actualChecks.find(row => row.table === check.table && row.name === check.name);
      if (!actual) continue;
      fail('CHECK validation:' + check.name, actual.validated === !/\sNOT VALID$/.test(check.definition));
      add('CHECK definition:' + check.name, text(actual.definition) === text(check.definition) ? 'PASS' : 'NOT VERIFIED', 'Deparser text mismatch is not proof of semantic equivalence; no temporary DDL parser probe');
    }
    if (constraints.some(row => !['p', 'u', 'c', 'f'].includes(row.type))) add('unreviewed constraint kind', 'FAIL');
  }
  const indexes = rows('indexes');
  if (indexes) {
    for (const index of indexes) fail('index properties:' + index.name, index.valid === true && index.ready === true && index.immediate === true
      && index.nulls_not_distinct === false && index.key_count === index.total_count && index.method === 'btree' && index.expressions === null
      && index.default_order === true && index.default_ops === true && index.default_collation === true);
    for (const wanted of expected.indexes) {
      const actual = indexes.find(row => row.table === wanted.table && (wanted.name ? row.name === wanted.name : same(row.fields, wanted.fields) && row.unique && !row.predicate));
      fail('index:' + (wanted.name || wanted.table + '.' + wanted.fields.join(',')), !!actual && actual.unique === wanted.unique && same(actual.fields, wanted.fields));
      if (actual) add('index predicate:' + actual.name, (actual.predicate === null || typeof actual.predicate === 'string')
        && text(actual.predicate) === text(wanted.predicate) ? 'PASS' : 'NOT VERIFIED');
    }
    for (const actual of indexes.filter(row => !row.primary)) if (!expected.indexes.some(wanted => wanted.table === actual.table
      && (wanted.name ? wanted.name === actual.name : wanted.unique && actual.unique && same(wanted.fields, actual.fields) && !actual.predicate))) add('unreviewed index:' + actual.name, 'FAIL');
    for (const actual of indexes.filter(row => row.unique && !row.primary)) {
      const siblings = indexes.filter(row => row.table === actual.table && row.unique && !row.primary && same(row.fields, actual.fields) && text(row.predicate) === text(actual.predicate));
      if (siblings.length > 1 && !expected.indexes.some(wanted => wanted.table === actual.table && wanted.name === actual.name)) add('ambiguous duplicate unique index:' + actual.name, 'NOT VERIFIED');
    }
  }
  const triggers = rows('triggers');
  if (triggers) {
    const actual = triggers.filter(row => !row.internal);
    fail('trigger catalog completeness', triggers.every(row => typeof row.internal === 'boolean'));
    fail('trigger inventory', same(actual.map(row => row.table + '.' + row.name).sort(), expected.triggers.map(row => row.table + '.' + row.name).sort()));
    fail('origin triggers', triggers.every(row => row.enabled === 'O'));
    for (const wanted of expected.triggers) fail('trigger:' + wanted.name, actual.some(row => row.table === wanted.table && row.name === wanted.name
      && row.trigger_type === wanted.trigger_type && row.function_schema === 'public' && row.function_name === wanted.function_name
      && String(row.constraint_oid) === '0' && row.args === 0 && row.columns === '' && row.condition === null));
  }
  const functions = rows('functions');
  if (functions) {
    fail('function inventory', same(functions.map(row => row.name).sort(), expected.functions.map(row => row.name).sort()));
    for (const wanted of expected.functions) fail('function:' + wanted.name, functions.some(row => row.name === wanted.name && text(row.body) === wanted.body
      && row.args === 0 && row.returns_trigger === true && row.language === 'plpgsql' && row.security_definer === false && row.config === null
      && row.volatility === 'v' && row.strict === false && row.leakproof === false && row.kind === 'f' && row.parallel === 'u'
      && row.returns_set === false && row.argument_defaults === 0 && String(row.support) === '0'));
  }
  if (rows('eventTriggers')) fail('event triggers', rows('eventTriggers').length === 0);
  for (const [key, approval] of [['dependencies', 'reviewedDependencyDigest'], ['security', 'reviewedSecurityDigest']]) {
    if (rows(key)) add(key + ' review', target[approval] ? (hash(rows(key)) === target[approval] ? 'PASS' : 'FAIL') : 'NOT VERIFIED', 'Requires separately reviewed target-specific inventory');
  }
  for (const scan of plan.scans) {
    const value = rows(scan.key)?.length === 1 ? rows(scan.key)[0].invalid : null;
    add(scan.key, typeof value !== 'string' || !/^\d+$/.test(value) ? 'NOT VERIFIED' : BigInt(value) === 0n ? 'PASS' : 'FAIL');
  }
  return { status: results.some(row => row.status === 'FAIL') ? 'FAIL' : results.some(row => row.status === 'NOT VERIFIED') ? 'NOT VERIFIED' : 'PASS',
    results, contractDigest: plan.contractDigest, activation: 'CLOSED', policyApproved: POLICY_STATUS.operations === 'APPROVED', grantsActivated: false };
}
module.exports = { buildPreflightPlan, assessPreflight, registeredModels, parseForeignKey, identityQueries, ADDED, q, hash };
