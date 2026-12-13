// Explicit catalog DATA provisioning only. Importing this file does no DB work.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Sequelize, Transaction } = require('sequelize');
const { databaseEnvironment } = require('../config/env');
const { CATALOG } = require('../services/coopPrerequisites');
const { isDisposableDatabase } = require('../db/developmentTarget');

const PROGRAMS = ['IT', 'INE'];
const TABLES = ['coop_prerequisite_catalog_courses', 'coop_prerequisite_catalog_programs'];
const MESSAGES = Object.freeze({
  ARGUMENTS: 'Use preview or --apply --confirm=<target>; optional --database=cwie_disposable_<name> selects an isolated development target.',
  TARGET: 'Only local development PostgreSQL 16/public on the confirmed CWIE target, outside recovery, is allowed.',
  TABLES_REQUIRED: 'Required public Catalog tables are missing. This seeder does not install schema.',
  SOURCE_CATALOG: 'Source CATALOG requires manual review; no replacement data is generated.',
  MANUAL_REVIEW: 'Existing Catalog data requires manual review. No automatic repair was attempted.',
  MODEL_VALIDATION: 'Catalog Model validation failed. No field values are displayed.',
  OPERATION: 'Catalog seeding failed or its transaction outcome is unconfirmed. Review the target/data and run preview before retrying.',
});
class SeedError extends Error {
  constructor(code) { super(MESSAGES[code]); this.code = code; }
}
const fail = code => { throw new SeedError(code); };

function options(args) {
  const targets = args.filter(arg => arg.startsWith('--database='));
  if (targets.length > 1) fail('ARGUMENTS');
  const database = targets[0]?.slice(11);
  if (database && database !== 'cwie_system' && !isDisposableDatabase(database) || targets.length && !database) fail('ARGUMENTS');
  const flags = args.filter(arg => !arg.startsWith('--database='));
  if (!flags.length || flags.length === 1 && flags[0] === '--preview') return { apply: false, database };
  if (flags.length === 2 && flags.includes('--apply') && flags.includes('--confirm=' + (database || 'cwie_system'))) return { apply: true, database };
  fail('ARGUMENTS');
}
function sourceCatalog() {
  const text = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 255;
  if (Object.keys(CATALOG).length !== PROGRAMS.length) fail('SOURCE_CATALOG');
  for (const program of PROGRAMS) {
    const rows = CATALOG[program];
    if (!Array.isArray(rows) || rows.length !== 5 || rows.some(row => !Array.isArray(row)
      || ![2, 3].includes(row.length) || typeof row[0] !== 'string' || !/^[0-9]{9}$/.test(row[0]) || !text(row[1])
      || row[2] != null && !text(row[2])) || new Set(rows.map(row => row[0])).size !== rows.length) fail('SOURCE_CATALOG');
  }
}
function connection(database) {
  require('dotenv').config({ path: path.join(__dirname, '../../.env'), quiet: true });
  const config = databaseEnvironment();
  if (database) config.database = database;
  // Match existing local development guards, without importing a schema tool.
  if (process.env.NODE_ENV !== 'development' || !(config.database === 'cwie_system' || database && isDisposableDatabase(config.database)) || config.port !== 5432
    || !(['localhost', '127.0.0.1', '::1'].includes(config.host)
      || config.host === 'postgres' && fs.existsSync('/.dockerenv'))) fail('TARGET');
  return new Sequelize(config.database, config.username, config.password, {
    dialect: 'postgres', host: config.host, port: config.port, logging: false,
    dialectOptions: { connectionTimeoutMillis: 5000 }, pool: { acquire: 10000 },
  });
}
async function validate(rows) {
  try { for (const row of rows) await row.validate(); }
  catch { fail('MODEL_VALIDATION'); }
}

async function planData(Program, Course, transaction, context) {
  context.stage = 'DATA_REVIEW';
  const programs = await Program.findAll({ transaction });
  const courses = await Course.findAll({ transaction });
  const pending = [], review = [];
  let preserved = 0;
  if (programs.some(row => !PROGRAMS.includes(row.program)) || courses.some(row => !PROGRAMS.includes(row.program))) {
    review.push({ reason: 'UNKNOWN_PROGRAM' });
  }
  for (const program of PROGRAMS) {
    const states = programs.filter(row => row.program === program);
    const existing = courses.filter(row => row.program === program);
    if (!states.length) {
      if (existing.length) { review.push({ program, reason: 'COURSES_WITHOUT_PROGRAM' }); continue; }
      pending.push({ program, courses: CATALOG[program].map(([course_code, course_name, english_name], display_order) => ({
        id: randomUUID(), program, course_code, course_name, english_name: english_name || null,
        is_active: true, display_order, version: 1,
        criteria_set_id: null, minimum_grade: null, archived_at: null, updated_by: null,
      })) });
      continue;
    }
    preserved += 1;
    if (states.length !== 1 || !/^[1-9][0-9]*$/.test(String(states[0].revision))) review.push({ program, reason: 'PROGRAM_STATE' });
    // The program row is the seed marker. PostgreSQL owns the live catalog:
    // staff may add/delete courses, including all of them. Never enforce the
    // initial five-course template on existing data or fill it back in.
    const keys = existing.map(row => JSON.stringify([row.criteria_set_id, row.course_code]));
    if (new Set(keys).size !== keys.length) review.push({ program, reason: 'DUPLICATE_COURSE' });
    if (existing.some(row => !Number.isInteger(row.version) || row.version < 1
      || !Number.isInteger(row.display_order) || row.display_order < 0 || row.display_order > 10000)) review.push({ program, reason: 'COURSE_STATE' });
    try { await validate([...states, ...existing]); }
    catch { review.push({ program, reason: 'EXISTING_MODEL_VALIDATION' }); }
  }
  if (review.length) { context.review = review; fail('MANUAL_REVIEW'); }
  // Validate BOTH complete programs before the first INSERT, in preview too.
  context.stage = 'MODEL_VALIDATION';
  await validate(pending.flatMap(item => [Program.build({ program: item.program, revision: '1' }),
    ...item.courses.map(values => Course.build(values))]));
  return { pending, preserved };
}

function report(error, context) {
  const code = error instanceof SeedError ? error.code : 'OPERATION';
  console.error(MESSAGES[code]);
  if (process.env.NODE_ENV !== 'development') return;
  const state = [error?.original?.code, error?.parent?.code].find(value => typeof value === 'string'
    && /^(?:08|0A|22|23|25|28|3D|3F|40|42|53|54|55|57|58|XX)[0-9A-Z]{3}$/.test(value));
  // Only our static stages/review reasons, known program IDs and counts enter
  // this context. Never print an exception message/object, SQL, values or rows.
  console.error(JSON.stringify({ stage: context.stage, category: code,
    ...(state ? { sqlstate: state } : {}), ...(context.review ? { review: context.review } : {}) }));
}

async function main(args = process.argv.slice(2)) {
  const context = { stage: 'ARGUMENTS' };
  let db, result, failed = false;
  try {
    const { apply, database } = options(args);
    context.stage = 'SOURCE_VALIDATION';
    sourceCatalog();
    context.stage = 'TARGET_GUARD';
    db = connection(database);
    context.stage = 'MODEL_LOAD';
    // Factories only: no association registry, initializer, schema comparator,
    // installer, account model or grant model is loaded by this seeder.
    const Program = require('../models/coopPrerequisiteCatalogProgram.model')(db).schema('public');
    const Course = require('../models/coopPrerequisiteCatalogCourse.model')(db).schema('public');
    context.stage = 'TRANSACTION_BEGIN';
    result = await db.transaction({ isolationLevel: apply ? Transaction.ISOLATION_LEVELS.READ_COMMITTED : Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async transaction => {
      if (!apply) await db.query('SET TRANSACTION READ ONLY', { transaction });
      context.stage = 'TARGET_VERIFY';
      await db.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s'", { transaction });
      const [[target]] = await db.query(`SELECT current_database() AS database, current_schema() AS schema,
        current_setting('server_version_num')::int AS version, pg_is_in_recovery() AS recovery`, { transaction });
      if (target.database !== db.config.database || target.schema !== 'public'
        || Math.floor(target.version / 10000) !== 16 || target.recovery) fail('TARGET');
      await db.query('SET LOCAL search_path=public', { transaction });
      context.stage = 'TABLE_PRESENCE';
      const [tables] = await db.query("SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname='public' AND tablename IN (:tables)", { replacements: { tables: TABLES }, transaction });
      if (tables.length !== TABLES.length || TABLES.some(table => !tables.some(row => row.tablename === table))) fail('TABLES_REQUIRED');
      if (apply) {
        context.stage = 'DATA_LOCK';
        // Keep the established catalog advisory key; table locks serialize
        // staff/other writers that do not take that key, before reading data.
        await db.query('SELECT pg_advisory_xact_lock(624061106)', { transaction });
        await db.query('LOCK TABLE public.coop_prerequisite_catalog_courses, public.coop_prerequisite_catalog_programs IN SHARE ROW EXCLUSIVE MODE', { transaction });
      }
      const { pending, preserved } = await planData(Program, Course, transaction, context);
      const count = pending.reduce((sum, item) => sum + item.courses.length, 0);
      if (apply) for (const item of pending) {
        context.stage = 'INSERT_PROGRAM';
        await Program.create({ program: item.program, revision: '1' }, { transaction });
        context.stage = 'INSERT_COURSES';
        await Course.bulkCreate(item.courses, { validate: true, transaction });
      }
      context.stage = 'TRANSACTION_COMMIT';
      return { database: target.database, mode: apply ? 'apply' : 'preview',
        programs_to_create: pending.length, courses_to_create: count,
        programs_created: apply ? pending.length : 0, courses_created: apply ? count : 0,
        programs_preserved: preserved, grants_created: 0,
        ...(!apply ? { note: 'Preview is read-only and advisory; apply rechecks data under locks.' } : {}) };
    });
  } catch (error) { failed = true; report(error, context); process.exitCode = 1; }
  finally {
    if (db) try { await db.close(); }
    catch (error) { failed = true; report(error, { stage: 'CONNECTION_CLOSE' }); process.exitCode = 1; }
  }
  if (!failed) console.log(JSON.stringify(result));
}
if (require.main === module) main().catch(() => { console.error(MESSAGES.OPERATION); process.exitCode = 1; });
module.exports = { main };
