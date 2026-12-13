const { randomUUID } = require("node:crypto");
const { requireDevelopment, isDisposableDatabase } = require('./developmentTarget');
const { QueryTypes } = require("sequelize");
const integrity = require("./postgresIntegrity");
const { parseTriggerContract, triggerCatalogSql, triggerDifferences } = require("./triggerVerification");
const { functionContract, functionCatalogSql, functionDifferences } = require("./functionVerification");
const { defaultValueSchemable } = require("sequelize/lib/utils");

// Preserve grouping, casts, quoted identifiers and string contents. Textual
// differences alone never prove that two PostgreSQL expressions are equivalent.
const normalizeDefinition = sql => sql.trim();

async function compareConstraintDefinitions(sequelize, transaction, item, actualDefinition) {
  if (item.fields && ['u', 'f'].includes(item.type)) {
    const rows = await sequelize.query(`SELECT k.contype, k.convalidated, k.condeferrable, k.condeferred, rc.relname AS target, rc.relnamespace='public'::regnamespace AS target_public, k.confdeltype, k.confupdtype,
      ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY x(num,ord) JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=x.num ORDER BY ord) AS fields,
      ARRAY(SELECT a.attname::text FROM unnest(k.confkey) WITH ORDINALITY x(num,ord) JOIN pg_attribute a ON a.attrelid=k.confrelid AND a.attnum=x.num ORDER BY ord) AS target_fields
      FROM pg_constraint k LEFT JOIN pg_class rc ON rc.oid=k.confrelid
      WHERE k.conrelid=to_regclass(:table) AND k.conname=:name`,
    { replacements: { table: `public.${item.table_name}`, name: item.name }, type: QueryTypes.SELECT, transaction });
    const row = rows[0];
    return !!row && row.convalidated && !row.condeferrable && !row.condeferred
      && row.contype === item.type && JSON.stringify(row.fields) === JSON.stringify(item.fields)
      && (item.type !== 'f' || (row.target_public && row.target === item.target && JSON.stringify(row.target_fields) === JSON.stringify(item.targetFields) && row.confdeltype === 'r' && row.confupdtype === 'a'));
  }
  if (item.type !== "c") return normalizeDefinition(actualDefinition) === normalizeDefinition(item.definition);
  const check = /^CHECK\s*\([\s\S]*\)(?:\s+NOT VALID)?$/;
  if (!check.test(actualDefinition.trim()) || !check.test(item.definition.trim())) return false;
  const notValid = /\sNOT VALID$/.test(item.definition.trim());
  if (/\sNOT VALID$/.test(actualDefinition.trim()) !== notValid) return false;
  if (normalizeDefinition(actualDefinition) === normalizeDefinition(item.definition)) return true;
  if (!transaction) return false;

  // Reparse BOTH definitions against the same column types/collations using
  // PostgreSQL's parser. LIKE copies no rows, indexes, defaults or CHECKs. Only
  // a session-local temporary relation is created; the real table is untouched.
  const quote = name => sequelize.getQueryInterface().queryGenerator.quoteIdentifier(name);
  const probe = `cwie_check_${randomUUID().replaceAll("-", "")}`;
  try {
    await sequelize.query(`CREATE TEMP TABLE ${quote(probe)} (LIKE public.${quote(item.table_name)}) ON COMMIT DROP`, { transaction });
    let actualSql = actualDefinition;
    let expectedSql = item.definition;
    let equivalent = false;
    const seen = new Set();
    // IN on varchar can first deparse as a whole-array cast. Parsing that
    // deparsed SQL can instead put the cast on each ARRAY element. Feed BOTH
    // outputs back through PostgreSQL, on this same relation and transaction.
    // Never strip casts/grouping, rewrite literals, or evaluate sample rows.
    // Equality is required; stability, cycles or exhausting the bound alone
    // do not establish equivalence. Three passes include two round trips.
    for (let pass = 0; pass < 3; pass += 1) {
      await sequelize.query(`ALTER TABLE pg_temp.${quote(probe)} ADD CONSTRAINT actual_check ${actualSql}, ADD CONSTRAINT expected_check ${expectedSql}`, { transaction });
      const expressions = await sequelize.query(`SELECT conname, pg_get_expr(conbin,conrelid,false) AS expression,
        convalidated, connoinherit FROM pg_constraint
        WHERE conrelid=CAST(:probe AS regclass) AND conname IN ('actual_check','expected_check')`,
      { replacements: { probe: `pg_temp.${probe}` }, type: QueryTypes.SELECT, transaction });
      const actual = expressions.find(row => row.conname === "actual_check");
      const expected = expressions.find(row => row.conname === "expected_check");
      if (expressions.length !== 2 || typeof actual?.expression !== "string" || typeof expected?.expression !== "string"
        || actual.convalidated !== !notValid || expected.convalidated !== !notValid
        || actual.connoinherit !== false || expected.connoinherit !== false) break;
      if (actual.expression === expected.expression) { equivalent = true; break; }
      const pair = JSON.stringify([actual.expression, expected.expression]);
      if (seen.has(pair) || pass === 2) break;
      seen.add(pair);
      // Keep validation state outside pg_get_expr(), which only returns the
      // expression. All other SQL comes verbatim from the server deparser.
      const suffix = notValid ? " NOT VALID" : "";
      actualSql = `CHECK (${actual.expression})${suffix}`;
      expectedSql = `CHECK (${expected.expression})${suffix}`;
      await sequelize.query(`ALTER TABLE pg_temp.${quote(probe)} DROP CONSTRAINT actual_check, DROP CONSTRAINT expected_check`, { transaction });
    }
    await sequelize.query(`DROP TABLE pg_temp.${quote(probe)}`, { transaction });
    return equivalent;
  } catch (error) {
    throw new Error(`Constraint drift: ${item.table_name}.${item.name}: unable to verify CHECK definition`, { cause: error });
  }
}
const normalizeDefault = sql => sql == null ? null : sql.toLowerCase()
  .replace(/::character varying/g, "").replace(/::[\w".]+(?:\([^)]*\))?/g, "").replace(/\s+/g, "").replace(/now\(\)/g, "current_timestamp");
const normalizePredicate = sql => sql == null ? null : sql.replace(/^WHERE\s+/i, "")
  .replace(/::(?:character varying|[\w.]+)(?:\[\])?/g, "")
  .replace(/\bIN\s*\(([^()]*)\)/gi, "=ANY(ARRAY[$1])")
  .replace(/"([^"]+)"/g, "$1").replace(/\bis_current\s*=\s*true\b/gi, "is_current")
  .replace(/!=/g, "<>").replace(/[\s()]/g, "");

const normalizeType = type => type.toLowerCase().replace(/character varying/g, "varchar")
  .replace(/character\(/g, "char(").replace(/decimal/g, "numeric").replace(/\s+/g, "");

async function inspectColumns(sequelize, transaction, { allowMissingTables = false } = {}) {
  const rows = await sequelize.query(`SELECT c.relname AS table_name, a.attname AS column_name,
    format_type(a.atttypid,a.atttypmod) AS type, a.attnotnull AS not_null,
    pg_get_expr(d.adbin,d.adrelid) AS default_sql,
    ARRAY(SELECT enumlabel::text FROM pg_enum WHERE enumtypid=a.atttypid ORDER BY enumsortorder) AS enum_values
    FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
    WHERE n.nspname='public' AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped`,
  { type: QueryTypes.SELECT, transaction });
  const errors = [];
  for (const model of Object.values(sequelize.models)) {
    const columns = rows.filter(row => row.table_name === model.tableName);
    if (!columns.length && allowMissingTables) continue;
    for (const [name, attribute] of Object.entries(model.rawAttributes)) {
      if (attribute.type.key === "VIRTUAL") continue;
      const field = attribute.field || name;
      const column = columns.find(row => row.column_name === field);
      if (!column) { errors.push(`${model.tableName}.${field}: missing`); continue; }
      const matchesType = attribute.type.key === "ENUM"
        ? JSON.stringify(column.enum_values) === JSON.stringify(attribute.type.values)
        : normalizeType(column.type) === normalizeType(attribute.type.toSql());
      if (!matchesType || column.not_null !== (attribute.primaryKey === true || attribute.allowNull === false)) {
        errors.push(`${model.tableName}.${field}: type/nullability mismatch`);
      }
      const expectedDefault = attribute.defaultValue != null && defaultValueSchemable(attribute.defaultValue)
        ? sequelize.getQueryInterface().queryGenerator.escape(attribute.defaultValue, attribute) : null;
      if (normalizeDefault(column.default_sql) !== normalizeDefault(expectedDefault)) errors.push(`${model.tableName}.${field}: default mismatch`);
    }
    const expected = Object.values(model.rawAttributes).map(attribute => attribute.field);
    for (const column of columns) if (!expected.includes(column.column_name)) errors.push(`${model.tableName}.${column.column_name}: unmodeled column`);
  }
  if (errors.length) throw new Error(`Schema differs from models; review a non-destructive forward SQL update (do not reset cwie_system):\n${errors.join("\n")}`);
  return rows.filter(row => Object.values(sequelize.models).some(model => model.tableName === row.table_name)).length;
}

async function applyIntegrity(sequelize, transaction) {
  // Fail closed on unsupported contracts before installing any integrity DDL.
  for (const item of integrity.triggers) parseTriggerContract(item);
  for (const item of integrity.functions) functionContract(item);
  const select = sql => sequelize.query(sql, { type: QueryTypes.SELECT, transaction });
  const quote = name => sequelize.getQueryInterface().queryGenerator.quoteIdentifier(name);
  const constraints = await select(`SELECT c.relname AS table_name,k.conname AS name,pg_get_constraintdef(k.oid) AS definition
    FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'`);
  for (const item of integrity.constraints) {
    const existing = constraints.find(row => row.table_name === item.table_name && row.name === item.name);
    if (existing) {
      if (!await compareConstraintDefinitions(sequelize, transaction, item, existing.definition)) throw new Error(`Constraint drift: ${item.table_name}.${item.name}`);
      continue;
    }
    await sequelize.query(`ALTER TABLE public.${quote(item.table_name)} ADD CONSTRAINT ${quote(item.name)} ${item.definition}`, { transaction });
  }
  const functions = await select(functionCatalogSql);
  for (const item of integrity.functions) {
    const actual = functions.find(row => row.name === item.name);
    if (!actual) await sequelize.query(item.definition, { transaction });
    else {
      const differences = functionDifferences(item, actual);
      if (differences.length) throw new Error(`Function drift: ${item.name}: ${differences.join(', ')}`);
    }
  }
  const triggers = await select(`SELECT c.relname AS table_name,t.tgname AS name FROM pg_trigger t
    JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal`);
  for (const item of integrity.triggers) {
    if (!triggers.some(row => row.table_name === item.table_name && row.name === item.name)) {
      await sequelize.query(item.definition, { transaction });
    }
  }
}

async function verifyIntegrity(sequelize, transaction) {
  const select = sql => sequelize.query(sql, { type: QueryTypes.SELECT, transaction });
  const constraints = await select(`SELECT c.relname AS table_name,k.conname AS name,pg_get_constraintdef(k.oid) AS definition
    FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'`);
  for (const item of integrity.constraints) {
    const actual = constraints.find(row => row.table_name === item.table_name && row.name === item.name);
    if (!actual || !await compareConstraintDefinitions(sequelize, transaction, item, actual.definition)) {
      throw new Error(`Constraint drift: ${item.table_name}.${item.name}`);
    }
  }
  const functions = await select(functionCatalogSql);
  for (const item of integrity.functions) {
    const differences = functionDifferences(item, functions.find(row => row.name === item.name));
    if (differences.length) throw new Error(`Function drift: ${item.name}: ${differences.join(', ')}`);
  }
  const predicates = await select(`SELECT c.relname AS name, pg_get_expr(i.indpred,i.indrelid) AS predicate
    FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'`);
  const foreignKeys = await select(`SELECT c.relname AS table_name, rc.relname AS target,
    ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY x(num,ord) JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=x.num ORDER BY ord) AS fields,
    ARRAY(SELECT a.attname::text FROM unnest(k.confkey) WITH ORDINALITY x(num,ord) JOIN pg_attribute a ON a.attrelid=k.confrelid AND a.attnum=x.num ORDER BY ord) AS target_fields,
    k.confdeltype AS delete_action,k.confupdtype AS update_action
    FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_class rc ON rc.oid=k.confrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND k.contype='f'`);
  const actions = { "NO ACTION": "a", RESTRICT: "r", CASCADE: "c", "SET NULL": "n", "SET DEFAULT": "d" };
  for (const model of Object.values(sequelize.models)) {
    for (const attribute of Object.values(model.rawAttributes)) {
      if (!attribute.references) continue;
      const target = attribute.references.model.tableName || attribute.references.model;
      if (!foreignKeys.some(row => row.table_name === model.tableName && row.fields.length === 1 && row.fields[0] === attribute.field
        && row.target === target && row.target_fields[0] === attribute.references.key
        && row.delete_action === actions[attribute.onDelete || "NO ACTION"] && row.update_action === actions[attribute.onUpdate || "NO ACTION"])) {
        throw new Error(`Foreign key drift: ${model.tableName}.${attribute.field}`);
      }
    }
    const indexes = await sequelize.getQueryInterface().showIndex(model.getTableName(), { transaction });
    const primaryFields = Object.values(model.rawAttributes).filter(attribute => attribute.primaryKey).map(attribute => attribute.field);
    if (!indexes.some(index => index.primary && JSON.stringify(index.fields.map(field => field.attribute)) === JSON.stringify(primaryFields))) {
      throw new Error(`Primary key drift: ${model.tableName}`);
    }
    for (const attribute of Object.values(model.rawAttributes)) {
      if (attribute.unique === true && !indexes.some(index => index.unique && index.fields.length === 1 && index.fields[0].attribute === attribute.field && !predicates.find(row => row.name === index.name)?.predicate)) {
        throw new Error(`Unique key drift: ${model.tableName}.${attribute.field}`);
      }
    }
    for (const index of model._indexes) {
      const actual = indexes.find(row => row.name === index.name);
      if (!actual || !!actual.unique !== !!index.unique || JSON.stringify(actual.fields.map(field => field.attribute)) !== JSON.stringify(index.fields)) {
        throw new Error(`Index drift: ${model.tableName}.${index.name}`);
      }
      const expectedPredicate = index.where ? sequelize.getQueryInterface().queryGenerator.whereQuery(index.where) : null;
      if (normalizePredicate(predicates.find(row => row.name === index.name)?.predicate) !== normalizePredicate(expectedPredicate)) {
        throw new Error(`Partial index drift: ${model.tableName}.${index.name}`);
      }
    }
  }
  const triggers = await select(triggerCatalogSql);
  for (const item of integrity.triggers) {
    const actual = triggers.find(row => row.table_name === item.table_name && row.name === item.name);
    const differences = triggerDifferences(item, actual);
    if (differences.length) {
      throw new Error(`Trigger drift: ${item.table_name}.${item.name}: ${differences.join("; ")}`);
    }
  }
}

async function initialize(sequelize, { reset = false, verifyEmpty = false, verifyOnly = false, confirmation, env = process.env } = {}) {
  requireDevelopment(sequelize, env, { allowDisposable: true });
  const database = sequelize.config.database;
  if ([reset, verifyEmpty, verifyOnly].filter(Boolean).length > 1) throw new Error("Initialization modes are mutually exclusive");
  if (!verifyOnly && confirmation !== database) throw new Error('Target confirmation must match the database name');
  if ((reset || verifyEmpty) && !isDisposableDatabase(database)) throw new Error('Reset/verify-empty require an explicitly confirmed cwie_disposable_* database; cwie_system is preserved');
  await sequelize.authenticate();
  const transaction = await sequelize.transaction();
  try {
    await sequelize.query("SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '60s'; SET LOCAL search_path = public", { transaction });
    const [[target]] = await sequelize.query(`SELECT current_database() AS database, current_schema() AS schema,
      current_setting('server_version_num')::int AS version, pg_is_in_recovery() AS recovery`, { transaction });
    if (target.database !== database || target.schema !== "public" || Math.floor(target.version / 10000) !== 16 || target.recovery) {
      throw new Error('Expected the confirmed PostgreSQL 16/public development target outside recovery');
    }
    await sequelize.query("SELECT pg_advisory_xact_lock(624061016)", { transaction });
    if (!reset && !verifyEmpty && !verifyOnly) await inspectColumns(sequelize, transaction, { allowMissingTables: true });
    if (reset || verifyEmpty) {
      const tables = await sequelize.query("SELECT tablename FROM pg_tables WHERE schemaname='public'", { type: QueryTypes.SELECT, transaction });
      // The disposable target's public schema belongs exclusively to this app.
      // Include old/renamed model tables so model edits do not break reset.
      // Drop the complete reviewed table set together with RESTRICT. External
      // dependencies fail and roll back instead of cascading into other schemas.
      const quote = name => sequelize.getQueryInterface().queryGenerator.quoteIdentifier(name);
      if (tables.length) await sequelize.query(`DROP TABLE ${tables.map(row => `public.${quote(row.tablename)}`).join(", ")} RESTRICT`, { transaction });
      const oldFunctions = await sequelize.query("SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS arguments FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')", { type: QueryTypes.SELECT, transaction });
      // Drop the complete function set together: internal dependencies are included,
      // while extension members and dependencies outside this set remain protected.
      if (oldFunctions.length) await sequelize.query(`DROP FUNCTION ${oldFunctions.map(item => `public.${quote(item.proname)}(${item.arguments})`).join(", ")} RESTRICT`, { transaction });
      const oldEnums = await sequelize.query("SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typtype='e'", { type: QueryTypes.SELECT, transaction });
      for (const item of oldEnums) await sequelize.query(`DROP TYPE public.${quote(item.typname)} RESTRICT`, { transaction });
      const [[empty]] = await sequelize.query(`SELECT
        (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f')) AS relations,
        (SELECT count(*) FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typtype IN ('e','d','c','r','m')) AS types,
        (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')) AS functions`, { transaction });
      if ([empty.relations, empty.types, empty.functions].some(count => Number(count) !== 0)) throw new Error('Disposable reset found unsupported public objects; review views/domains/sequences/procedures manually. No CASCADE was used');
      // Tables were dropped together with RESTRICT above. Never let Sequelize
      // perform a second implicit DROP ... CASCADE, even in an explicit reset.
      await sequelize.sync({ transaction });
    } else if (!verifyOnly) {
      await sequelize.sync({ transaction });
    }
    if (!verifyOnly) await applyIntegrity(sequelize, transaction);
    const columns = await inspectColumns(sequelize, transaction);
    await verifyIntegrity(sequelize, transaction);
    const [[counts]] = await sequelize.query(`SELECT
      (SELECT count(*)::int FROM pg_constraint k JOIN pg_namespace n ON n.oid=k.connamespace WHERE n.nspname='public') AS constraints,
      (SELECT count(*)::int FROM pg_indexes WHERE schemaname='public') AS indexes,
      (SELECT count(*)::int FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal) AS triggers`, { transaction });
    if (verifyEmpty || verifyOnly) await transaction.rollback();
    else await transaction.commit();
    return { database: target.database, tables: Object.keys(sequelize.models).length, columns, ...counts,
      reset, verifiedEmpty: verifyEmpty, verificationOnly: verifyOnly, rolledBack: verifyEmpty || verifyOnly };
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    throw error;
  }
}

async function main() {
  const [action, ...arguments_] = process.argv.slice(2);
  if (!["init", "reset", "verify-empty", "verify"].includes(action)
    || arguments_.some(argument => !/^--(?:confirm|database)=(?:cwie_system|cwie_disposable_[a-z0-9_]{1,40})$/.test(argument))
    || arguments_.filter(argument => argument.startsWith('--database=')).length > 1
    || arguments_.filter(argument => argument.startsWith('--confirm=')).length > 1) throw new Error('Invalid lifecycle arguments');
  const database = arguments_.find(argument => argument.startsWith('--database='))?.slice(11);
  const confirmation = arguments_.find(argument => argument.startsWith('--confirm='))?.slice(10);
  // Process-local override only, before the model connection is constructed.
  if (database) process.env.DB_NAME = database;
  const { sequelize } = require("../models");
  try {
    console.log(JSON.stringify(await initialize(sequelize, { reset: action === "reset", verifyEmpty: action === "verify-empty", verifyOnly: action === "verify", confirmation }), null, 2));
  } finally { await sequelize.close(); }
}
if (require.main === module) main().catch(error => {
  // Never print driver SQL, connection options or data embedded in exceptions.
  const safe = /^(?:Function drift:|Constraint drift:|Foreign key drift:|Primary key drift:|Index drift:|Partial index drift:|Schema differs from models;|Reset\/verify-empty require|Target confirmation must match|Disposable reset found)/.test(error.message || '');
  console.error(safe ? error.message : 'Initialization/verification refused. Check the local target and confirmation. Existing schema drift requires a reviewed forward SQL update; reset is limited to cwie_disposable_* targets. No SQL or credentials displayed.');
  process.exitCode = 1;
});
module.exports = { initialize, requireDevelopment, inspectColumns, normalizeDefinition, compareConstraintDefinitions };
