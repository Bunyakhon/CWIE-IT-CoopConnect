// PREPARED / NOT APPLIED / NOT DEPLOYMENT-READY.
// Pure source of a migration draft, NOT a runner. No connection, query, Model
// registration, CLI entry, startup hook or migration-framework registration.
// Do not execute statement arrays without the reviewed external preflight below.
const contract = require('./superAdminApproval.contract');
const integrity = require('../postgresIntegrity');
const { OPERATIONS } = require('../../services/superAdminApproval.policy');
const table = 'public.coop_request_reviews';
const q = name => '"' + name.replaceAll('"', '""') + '"';
const columns = Object.freeze([
  Object.freeze({ name: 'super_admin_id', sqlType: 'uuid' }),
  Object.freeze({ name: 'review_stage', sqlType: 'varchar(32)' }),
  Object.freeze({ name: 'operation_id', sqlType: 'uuid' }),
  Object.freeze({ name: 'command_sha256', sqlType: 'char(64)' }),
]);
const legacyChecks = contract.legacyConstraints;
const fk = contract.proposedConstraints.find(item => item.name === 'coop_reviews_super_admin_fk');
const expandedChecks = contract.proposedConstraints.filter(item => item !== fk);
const index = contract.proposedIndexes[0];
const withoutNotValid = definition => definition.replace(/\s+NOT VALID$/, '');
const add = (name, definition) => `ALTER TABLE ${table} ADD CONSTRAINT ${q(name)} ${definition}`;
const drop = name => `ALTER TABLE ${table} DROP CONSTRAINT ${q(name)}`;
const rename = (from, to) => `ALTER TABLE ${table} RENAME CONSTRAINT ${q(from)} TO ${q(to)}`;
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze); Object.freeze(value);
  }
  return value;
};

function buildMigrationDraft() {
  // All names/expressions come from the reviewed Model/prepared contract.
  // No IF EXISTS/IF NOT EXISTS: unexpected partial deployment must stop.
  const transactionSetup = [
    "SET LOCAL search_path = pg_catalog, public",
    "SET LOCAL lock_timeout = '5s'",
    "SET LOCAL statement_timeout = '180s'",
    "SET LOCAL idle_in_transaction_session_timeout = '180s'",
    `DO $target$ BEGIN
      IF current_database() <> 'intern_system'
        OR current_setting('server_version_num')::integer / 10000 <> 16
        OR pg_is_in_recovery() OR current_setting('transaction_read_only') <> 'off'
        OR current_setting('transaction_isolation') <> 'read committed'
        OR current_setting('session_replication_role') <> 'origin' THEN
        RAISE EXCEPTION 'Unexpected migration target or transaction settings';
      END IF;
      IF EXISTS (SELECT 1 FROM pg_event_trigger WHERE evtenabled <> 'D') THEN
        RAISE EXCEPTION 'Unreviewed DDL event triggers';
      END IF;
      IF NOT pg_try_advisory_xact_lock(624061016)
        OR NOT pg_try_advisory_xact_lock(63828018) THEN
        RAISE EXCEPTION 'Schema or Admin maintenance is active';
      END IF;
    END; $target$`,
    'LOCK TABLE public.admin_audit_logs, public.coop_request_reviews, public.super_admins IN ACCESS EXCLUSIVE MODE',
  ];
  const up = [
    ...columns.map(column => `ALTER TABLE ${table} ADD COLUMN ${q(column.name)} ${column.sqlType} NULL`),
    add(fk.name, fk.definition + ' NOT VALID'),
    `ALTER TABLE ${table} VALIDATE CONSTRAINT ${q(fk.name)}`,
    // Add + validate replacement checks BEFORE removing any original guard.
    // Legacy NOT VALID rows are scanned; a violation aborts, never repaired.
    ...expandedChecks.flatMap(check => [
      add(check.name + '_expanded', withoutNotValid(check.definition) + ' NOT VALID'),
      `ALTER TABLE ${table} VALIDATE CONSTRAINT ${q(check.name + '_expanded')}`,
    ]),
    ...legacyChecks.flatMap(check => [drop(check.name), rename(check.name + '_expanded', check.name)]),
    // Deliberately non-concurrent inside the same maintenance transaction.
    `CREATE UNIQUE INDEX ${q(index.name)} ON ${table} (${index.fields.map(q).join(', ')}) WHERE ${index.predicate}`,
    ...contract.proposedHistoryGuards.functions.map(item => item.definition.replace('CREATE OR REPLACE FUNCTION', 'CREATE FUNCTION')),
    ...contract.proposedHistoryGuards.triggers.map(item => item.definition),
  ];
  const rollbackBeforeTypedWrites = [
    // This guard is necessary but not sufficient: external dependency and exact
    // expanded-schema preflight still applies. Never discard typed history.
    `DO $rollback$ BEGIN
      IF EXISTS (SELECT 1 FROM ${table} WHERE actor_role='super_admin'
        OR super_admin_id IS NOT NULL OR review_stage IS NOT NULL
        OR operation_id IS NOT NULL OR command_sha256 IS NOT NULL)
        OR EXISTS (SELECT 1 FROM public.admin_audit_logs WHERE action='coop-request.review') THEN
        RAISE EXCEPTION 'Typed approval history or receipts exist; retain expanded schema';
      END IF;
    END; $rollback$`,
    ...legacyChecks.map(check => add(check.name + '_legacy_restore', check.definition)),
    ...legacyChecks.flatMap(check => [drop(check.name), rename(check.name + '_legacy_restore', check.name)]),
    ...contract.proposedHistoryGuards.triggers.map(item => `DROP TRIGGER ${q(item.name)} ON ${table}`),
    ...contract.proposedHistoryGuards.functions.map(item => `DROP FUNCTION public.${q(item.name)}() RESTRICT`),
    `DROP INDEX public.${q(index.name)}`,
    drop(fk.name),
    ...[...columns].reverse().map(column => `ALTER TABLE ${table} DROP COLUMN ${q(column.name)} RESTRICT`),
  ];
  return freeze({
    status: 'PREPARED_NOT_APPLIED', deploymentReady: false, activation: 'CLOSED',
    approvedPolicies: { D01: 'FIVE_OPERATIONS_DEPARTMENT_ONLY', D02: 'SAME_ADMIN_SEPARATE_COMMAND_TRANSACTION_AUDIT',
      history: 'APPEND_ONLY', signatory: 'OFFICIAL_DELEGATION_REQUIRED', D08: 'PLANNING_ONLY_EXECUTION_NOT_AUTHORIZED' },
    permissionActivationDependency: {
      approvedKeys: [...Object.values(OPERATIONS.advisor_review), ...Object.values(OPERATIONS.department_head_review), OPERATIONS.history],
      activeAllowlist: 'UNCHANGED', grants: 'NOT_ACTIVATED', scopeStorage: 'NOT_INSTALLED',
      existingConstraint: integrity.constraints.find(item => item.table_name === 'super_admins' && item.name === 'super_admin_permissions_check')?.definition,
      requirement: 'Align active permission allowlist/CHECK and explicit department grants only in an authorized activation release',
    },
    transaction: { isolation: 'READ COMMITTED', setup: transactionSetup,
      commit: 'Only after all externally reviewed integrity/preservation checks; never partial commits' },
    requiredPreflight: [
      'Separate D08 authorization, operator/server identity, verified backup/restore plan and maintenance window',
      'Pause application writes; snapshot exact deployed definitions/validation flags/owners/ACLs and dependency inventory',
      'Under these same locks verify ordinary public tables, no RLS/partition/inheritance/rules or unreviewed triggers',
      'Compare every legacy Review column/type/nullability/default/PK, all Review FKs/indexes and CHECK expressions with source',
      'Compare CHECK parse trees using the existing initializer strategy; never strip casts/grouping to claim equivalence',
      'Verify AdminAudit actor FK, append-only functions/triggers, SuperAdmin PK and unchanged permissions CHECK',
      'Require every new column/constraint/index/function/trigger name absent; reject unknown or partially expanded schema',
      'Scan legacy actor/transition/reason and orphan integrity; record aggregate counts only; abort on any invalid row',
      'Capture transaction-local keyed digests of legacy Review rows and protected rows/snapshots/checksums before DDL',
      'Use the prepared read-only preflight query plan and pure assessor; missing/ambiguous evidence must remain NOT VERIFIED',
      'Freeze reviewed source definitions; no query executor, live schema result or migration installer is supplied by this draft',
    ],
    expectedLegacyChecks: legacyChecks,
    expectedAuditGuards: {
      functions: integrity.functions.filter(item => item.name === 'admin_audit_log_guard').map(item => ({ ...item })),
      triggers: integrity.triggers.filter(item => item.table_name === 'admin_audit_logs').map(item => ({ ...item })),
    },
    expectedColumns: columns, up,
    requiredBeforeCommit: [
      'Verify exact expanded types, nullable/default-free new columns, validated FK/CHECKs, valid/ready partial unique index',
      'Verify exact enabled immutable Review guards and unchanged existing Audit/permission/ownership/ACL contracts',
      'Compare every retained row: remove only the four added NULL keys before comparing legacy Review digests',
      'Require no new Review/Audit rows, unchanged assignments, snapshots, rendered HTML and stored checksums',
      'Record safe schema-version evidence and preservation counts; no historical actor backfill or content rewrite',
    ],
    rollbackBeforeTypedWrites,
    readinessSources: { preflight: './superAdminApproval.preflight.js', preservation: './superAdminApproval.preservation.js',
      // The old SQL export was removed. This inactive proposal uses its kept
      // source preflight module; no replacement migration/SQL runner is added.
      readOnlySql: null,
      execution: 'NOT EXECUTED', activation: 'CLOSED' },
    rollbackRequirements: [
      'Before commit: rollback the single transaction on any error; close an aborted session transaction explicitly',
      'After commit: disable writers, verify exact expanded definitions/dependencies and absence of typed history/receipts',
      'Use transaction setup + exact expanded preflight + rollback statements + preservation verification atomically',
      'Restore the reviewed baseline CHECK definitions and their source NOT VALID state, never infer live baseline state',
      'If deployed baseline validation differs from source, stop and prepare a reviewed target-specific rollback',
      'If any typed data exists, keep schema/history and use a compatible application release; no destructive down migration',
      'If compatible recovery is impossible, require target-specific forward repair or authorized backup recovery accounting for all writes since backup',
    ],
    excluded: ['permission grants/allowlist changes', 'active Model/association registration',
      'snapshot/template/signatory policy', 'runtime readiness verifier', 'route/UI activation', 'migration ledger/runner'],
  });
}
module.exports = { buildMigrationDraft };
