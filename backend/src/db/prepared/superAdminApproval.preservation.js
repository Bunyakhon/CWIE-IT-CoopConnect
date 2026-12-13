// PREPARED / NOT EXECUTED. SELECT statements + pure before/after comparison.
// No connection, SQL executor, filesystem output, DDL, DML or activation path.
const integrity = require('../postgresIntegrity');
const { registeredModels, parseForeignKey, identityQueries, ADDED, q, hash } = require('./superAdminApproval.preflight');
const { OPERATIONS } = require('../../services/superAdminApproval.policy');
const actions = { 'NO ACTION': 'a', RESTRICT: 'r', CASCADE: 'c', 'SET NULL': 'n', 'SET DEFAULT': 'd' };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const bigint = value => typeof value === 'string' && /^\d+$/.test(value) ? BigInt(value) : null;
function buildPreservationPlan(models, { maxRowsPerTable = 100000 } = {}) {
  if (!Number.isSafeInteger(maxRowsPerTable) || maxRowsPerTable < 1 || maxRowsPerTable > 1000000) throw Error('Explicit bounded evidence size required');
  const all = registeredModels(models).sort((a, b) => a.tableName.localeCompare(b.tableName));
  const tables = all.map(model => model.tableName), queries = identityQueries(), foreignKeys = [];
  queries.inventory = `SELECT c.relname AS name, c.relkind AS kind, c.relrowsecurity AS row_security, c.relforcerowsecurity AS forced_row_security,
    c.relispartition AS partition, c.relhassubclass AS subclasses,
    EXISTS(SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid) AS inherited,
    EXISTS(SELECT 1 FROM pg_catalog.pg_rewrite r WHERE r.ev_class=c.oid) AS rules FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','f','v','m') ORDER BY c.relname`;
  for (const model of all) {
    const table = model.tableName, keys = Object.values(model.rawAttributes).filter(attr => attr.primaryKey).map(attr => attr.field);
    if (!keys.length) throw Error('Preservation requires a source PK: ' + table);
    queries['count:' + table] = `SELECT count(*)::text AS count FROM public.${q(table)}`;
    // Fingerprints are private verification state, not recoverable row copies.
    // Only the four new NULL fields of legacy Reviews may be excluded. A typed
    // row keeps all metadata, so unexpected writes cannot disappear in comparison.
    const empty = ADDED.map(field => `(j->>'${field}') IS NULL`).join(' AND ');
    const row = table === 'coop_request_reviews'
      ? `CASE WHEN j->>'actor_role'<>'super_admin' AND ${empty} THEN j-ARRAY[${ADDED.map(field => "'" + field + "'").join(',')}] ELSE j END` : 'j';
    queries['rows:' + table] = `SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(${keys.map(key => 't.' + q(key)).join(',')})::text,'UTF8')),'hex') AS key_fingerprint,
      pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to((${row})::text,'UTF8')),'hex') AS row_fingerprint
      FROM (SELECT * FROM public.${q(table)} ORDER BY ${keys.map(q).join(',')} LIMIT ${maxRowsPerTable + 1}) t
      CROSS JOIN LATERAL (SELECT pg_catalog.to_jsonb(t) AS j) AS fingerprint_source ORDER BY key_fingerprint`;
    for (const attr of Object.values(model.rawAttributes)) if (attr.references) foreignKeys.push({ table, fields: [attr.field],
      target: attr.references.model.tableName || attr.references.model, target_fields: [attr.references.key],
      delete_action: actions[attr.onDelete || 'NO ACTION'], update_action: actions[attr.onUpdate || 'NO ACTION'] });
  }
  foreignKeys.push(...integrity.constraints.filter(item => item.type === 'f').map(parseForeignKey));
  for (const [number, fk] of foreignKeys.entries()) queries['orphan:' + number] = `SELECT count(*)::text AS invalid FROM public.${q(fk.table)} c
    WHERE ${fk.fields.map(field => 'c.' + q(field) + ' IS NOT NULL').join(' AND ')} AND NOT EXISTS
    (SELECT 1 FROM public.${q(fk.target)} p WHERE ${fk.fields.map((field, index) => 'c.' + q(field) + '=p.' + q(fk.target_fields[index])).join(' AND ')})`;
  queries.history = `WITH history AS (
    SELECT coop_request_id,
      count(*) FILTER (WHERE decision='approve' AND from_status IN ('submitted','advisor_review') AND to_status='department_head_review') AS first_count,
      count(*) FILTER (WHERE decision='approve' AND from_status='department_head_review' AND to_status='approved') AS second_count,
      min(created_at) FILTER (WHERE decision='approve' AND to_status='department_head_review') AS first_time,
      min(created_at) FILTER (WHERE decision='approve' AND to_status='approved') AS second_time
    FROM public.coop_request_reviews GROUP BY coop_request_id)
    SELECT count(*) FILTER (WHERE h.first_count>1 OR h.second_count>1 OR h.second_time<h.first_time)::text AS ambiguous,
      count(*) FILTER (WHERE r.status IN ('approved','document_issued','in_progress') AND (h.first_count IS DISTINCT FROM 1::bigint OR h.second_count IS DISTINCT FROM 1::bigint))::text AS approved_without_evidence
    FROM public.coop_requests r LEFT JOIN history h ON h.coop_request_id=r.id`;
  const permissionCase = 'CASE ' + Object.entries(OPERATIONS).filter(([stage]) => stage !== 'history')
    .flatMap(([stage, decisions]) => Object.entries(decisions).map(([decision, permission]) =>
      `WHEN r.from_status='${stage}' AND r.decision='${decision}' THEN '${permission}'`)).join(' ') + ' END';
  queries.auditLinks = `SELECT (
    SELECT count(*) FROM public.coop_request_reviews r WHERE r.actor_role='super_admin' AND
      (SELECT count(*) FROM public.admin_audit_logs a WHERE a.action='coop-request.review' AND a.target_type='coop_request'
        AND a.target_id=r.coop_request_id::text AND a.actor_id::text=pg_catalog.to_jsonb(r)->>'super_admin_id'
        AND a.changes->>'review_id'=r.id::text AND a.changes->>'operation_id'=pg_catalog.to_jsonb(r)->>'operation_id'
        AND a.changes->>'stage'=pg_catalog.to_jsonb(r)->>'review_stage' AND a.changes->>'decision'=r.decision
        AND a.changes->>'from_status'=r.from_status AND a.changes->>'to_status'=r.to_status
        AND (a.changes->>'reason') IS NOT DISTINCT FROM r.reason
        AND a.changes->'authorization'->>'permission'=(${permissionCase})
        AND a.changes->'authorization'->'scope'->>'source'='verified_database_scope'
        AND (a.changes->'authorization'->'scope'->>'department') IS NOT NULL
        AND (a.changes->'authorization'->'scope'->>'department') IS NOT DISTINCT FROM (a.changes->'responsibility'->>'department')
        AND a.changes->'authorization'->'scope'->>'registry_id' IS NOT NULL
        AND a.changes->'authorization'->'scope'->>'grant_id' IS NOT NULL)<>1
    )::text AS missing_or_mismatched,
    (SELECT count(*) FROM public.admin_audit_logs a WHERE a.action='coop-request.review' AND NOT EXISTS
      (SELECT 1 FROM public.coop_request_reviews r WHERE r.id::text=a.changes->>'review_id' AND r.actor_role='super_admin'
        AND a.actor_id::text=pg_catalog.to_jsonb(r)->>'super_admin_id' AND a.target_id=r.coop_request_id::text))::text AS orphan_receipts`;
  for (const table of ['coop_documents', 'coop_document_revisions']) {
    queries['checksum:' + table] = `SELECT count(*) FILTER (WHERE
      (status='generated' AND (rendered_html IS NULL OR content_sha256 IS NULL)) OR
      (rendered_html IS NOT NULL AND content_sha256 IS DISTINCT FROM pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(rendered_html,'UTF8')),'hex')))::text AS invalid,
      count(*) FILTER (WHERE pg_catalog.jsonb_typeof(snapshot) IS DISTINCT FROM 'object')::text AS invalid_snapshot,
      count(*) FILTER (WHERE snapshot ? 'approval_schema_version' AND snapshot->>'approval_schema_version' NOT IN ('1','2'))::text AS unsupported_snapshot,
      count(*) FILTER (WHERE snapshot->>'approval_schema_version'='2')::text AS v2_snapshots FROM public.${q(table)}`;
  }
  queries.documentSubjects = `SELECT count(*)::text AS invalid FROM (
    SELECT d.snapshot,r.id,r.student_id FROM public.coop_documents d JOIN public.coop_requests r ON r.id=d.coop_request_id
    UNION ALL SELECT v.snapshot,r.id,r.student_id FROM public.coop_document_revisions v
      JOIN public.coop_documents d ON d.id=v.coop_document_id JOIN public.coop_requests r ON r.id=d.coop_request_id
    ) s WHERE (snapshot->'request'->>'id' IS NOT NULL AND snapshot->'request'->>'id'<>id::text)
      OR (snapshot->'request'->>'student_id' IS NOT NULL AND snapshot->'request'->>'student_id'<>student_id::text)
      OR (snapshot->'student'->>'id' IS NOT NULL AND snapshot->'student'->>'id'<>student_id::text)
      OR (snapshot->'subject'->>'coop_request_id' IS NOT NULL AND snapshot->'subject'->>'coop_request_id'<>id::text)
      OR (snapshot->'subject'->>'student_id' IS NOT NULL AND snapshot->'subject'->>'student_id'<>student_id::text)`;
  return { format: 1, tables, maxRowsPerTable, queries, queryDigest: hash({ tables, maxRowsPerTable, queries }), activation: 'CLOSED', notExecuted: true };
}
function assessPreservation(plan, before = {}, after = {}, { maintenanceEvidence } = {}) {
  const results = [], add = (item, status) => results.push({ item, status });
  const rows = (capture, key) => Array.isArray(capture[key]) && capture[key].every(row => row && typeof row === 'object' && !Array.isArray(row)) ? capture[key] : null;
  const count = (capture, key, field = 'invalid') => bigint(rows(capture, key)?.length === 1 ? rows(capture, key)[0][field] : null);
  const zero = (capture, key, field) => {
    const value = count(capture, key, field); return value === null ? 'NOT VERIFIED' : value === 0n ? 'PASS' : 'FAIL';
  };
  add('query contract fingerprint', hash({ tables: plan.tables, maxRowsPerTable: plan.maxRowsPerTable, queries: plan.queries }) === plan.queryDigest ? 'PASS' : 'FAIL');
  add('write quiescence across captures', typeof maintenanceEvidence === 'string' && maintenanceEvidence.trim() ? 'PASS' : 'NOT VERIFIED');
  const identityFields = ['database', 'database_oid', 'version_num', 'server_address', 'server_port', 'timezone', 'datestyle', 'extra_float_digits', 'encoding', 'effective_path'];
  const identities = [rows(before, 'identity')?.[0], rows(after, 'identity')?.[0]];
  if (identities.some(value => !value || identityFields.some(field => !Object.hasOwn(value, field)))
    || [before, after].some(capture => rows(capture, 'identity')?.length !== 1 || rows(capture, 'server')?.length !== 1
      || typeof rows(capture, 'server')?.[0]?.system_identifier !== 'string')) add('capture identity', 'NOT VERIFIED');
  else add('capture identity', identities.every(value => value.database === 'intern_system' && Math.floor(Number(value.version_num) / 10000) === 16
    && value.read_only === 'on' && value.isolation === 'repeatable read' && value.replication_role === 'origin' && value.recovery === false
    && same(value.effective_path, ['pg_catalog', 'public']))
    && identityFields.every(field => same(identities[0][field], identities[1][field]))
    && same(rows(before, 'server'), rows(after, 'server')) ? 'PASS' : 'FAIL');
  for (const [label, capture] of [['before', before], ['after', after]]) {
    const inventory = rows(capture, 'inventory');
    add(label + ':table inventory', !inventory ? 'NOT VERIFIED' : same(inventory.map(row => row.name).sort(), [...plan.tables].sort())
      && inventory.every(row => row.kind === 'r' && row.row_security === false && row.forced_row_security === false
        && row.partition === false && row.subclasses === false && row.inherited === false && row.rules === false) ? 'PASS' : 'FAIL');
    for (const key of Object.keys(plan.queries).filter(key => key.startsWith('orphan:'))) add(label + ':' + key, zero(capture, key));
    for (const field of ['ambiguous', 'approved_without_evidence']) add(label + ':history:' + field, count(capture, 'history', field) === null
      || count(capture, 'history', field) !== 0n ? 'NOT VERIFIED' : 'PASS');
    for (const field of ['missing_or_mismatched', 'orphan_receipts']) add(label + ':audit:' + field, zero(capture, 'auditLinks', field));
    for (const table of ['coop_documents', 'coop_document_revisions']) {
      for (const field of ['invalid', 'invalid_snapshot']) add(label + ':' + table + ':' + field, zero(capture, 'checksum:' + table, field));
      for (const field of ['unsupported_snapshot', 'v2_snapshots']) add(label + ':' + table + ':' + field,
        count(capture, 'checksum:' + table, field) === 0n ? 'PASS' : 'NOT VERIFIED');
    }
    add(label + ':document subjects', zero(capture, 'documentSubjects'));
  }
  const hex = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  for (const table of plan.tables) {
    const counts = [count(before, 'count:' + table, 'count'), count(after, 'count:' + table, 'count')];
    const captures = [rows(before, 'rows:' + table), rows(after, 'rows:' + table)];
    add('count:' + table, counts.includes(null) ? 'NOT VERIFIED' : counts[0] === counts[1] ? 'PASS' : 'FAIL');
    if (counts.includes(null) || captures.includes(null)) { add('preserve:' + table, 'NOT VERIFIED'); continue; }
    if (counts.some(value => value > BigInt(plan.maxRowsPerTable))) { add('preserve:' + table, 'NOT VERIFIED'); continue; }
    if (captures.some((values, index) => BigInt(values.length) !== counts[index]
      || values.some(row => !hex(row.key_fingerprint) || !hex(row.row_fingerprint))
      || new Set(values.map(row => row.key_fingerprint)).size !== values.length)) { add('preserve:' + table, 'NOT VERIFIED'); continue; }
    const signature = values => values.map(row => row.key_fingerprint + ':' + row.row_fingerprint).sort();
    add('preserve:' + table, counts[0] === counts[1] && same(signature(captures[0]), signature(captures[1])) ? 'PASS' : 'FAIL');
  }
  // Never echo input rows, IDs, fingerprints, account data or raw SQL errors.
  return { status: results.some(row => row.status === 'FAIL') ? 'FAIL' : results.some(row => row.status === 'NOT VERIFIED') ? 'NOT VERIFIED' : 'PASS',
    results, queryDigest: plan.queryDigest, activation: 'CLOSED' };
}
module.exports = { buildPreservationPlan, assessPreservation };
