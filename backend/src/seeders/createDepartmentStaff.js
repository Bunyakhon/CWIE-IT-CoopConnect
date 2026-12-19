// Explicit local-development provisioning; staff:create and staff:seed share
// this entry point. Importing the module never connects or creates accounts.
const fs = require('node:fs');
const path = require('node:path');
const { Op, fn, col, where } = require('sequelize');
const { localConnection, preflight } = require('../db/prepareSuperAdminSchema');

const SEED_FILE = path.join(__dirname, 'data/staff.seed.local.json');
const TEXT_LIMITS = { first_name: 100, last_name: 100, department: 255 };
const ENGLISH_FIELDS = ['first_name_en', 'last_name_en'];
const ROW_KEYS = [...Object.keys(TEXT_LIMITS), ...ENGLISH_FIELDS, 'email', 'position', 'status', 'email_verified', 'proposed_role'];
const ROOT_KEYS = ['staff', 'ready_for_import', 'environment', 'database', 'note', 'email_pattern'];
// Same actors and lock ordering as Teacher Seeder, without modifying its
// runtime-accepted implementation or importing the application bootstrap.
const ACTORS = [
  ['Company', 'company'], ['DepartmentStaff', 'departmentStaff'], ['Mentor', 'mentor'],
  ['Student', 'student'], ['SuperAdmin', 'superAdmin'], ['Teacher', 'teacher'],
];
const ERRORS = Object.freeze({
  ARGUMENTS: 'Use preview (no arguments or --preview), or --apply --confirm=cwie_system.',
  SEED_FILE: 'Private staff seed is missing, unreadable, invalid UTF-8 or invalid JSON.',
  SEED_METADATA: 'Seed must identify development/cwie_system, readiness and the supported format. Password fields are not supported.',
  SEED_ROWS: 'Seed must contain a non-empty staff array with supported fields.',
  SEED_VALUES: 'A staff record has invalid text, email, active status or draft metadata.',
  SEED_DUPLICATE: 'Seed contains a duplicate email or staff identity within a department.',
  NOT_READY: 'Seed ready_for_import is false. Review the private input before marking it ready; apply is blocked.',
  TERMINAL: 'Apply requires an interactive terminal for hidden password input and confirmation.',
  PASSWORD: 'Passwords must match, contain no surrounding/control whitespace and fit within 72 UTF-8 bytes. Staff Model validation also applies.',
  DEPARTMENT: 'Every department must exactly match an existing Teacher department; no department is inferred or created.',
  CONFLICT: 'An email belongs to another actor, staff data differs, or multiple existing accounts match. No accounts were inserted.',
  MODEL: 'Staff Model validation rejected a record. No field values are displayed.',
  OPERATION: 'Provisioning failed or its commit outcome is unconfirmed. Check the development target/schema, then run preview before retrying. No SQL or private details are displayed.',
});
class SeedError extends Error {
  constructor(code) { super(ERRORS[code]); this.code = code; }
}
const fail = code => { throw new SeedError(code); };
const normalizeEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const identityKey = row => JSON.stringify([row.first_name.trim().normalize('NFC'), row.last_name.trim().normalize('NFC'), row.department]);

function options(args) {
  if (!args.length || (args.length === 1 && args[0] === '--preview')) return { apply: false };
  if (args.length === 2 && new Set(args).size === 2 && args.includes('--apply') && args.includes('--confirm=cwie_system')) return { apply: true };
  fail('ARGUMENTS');
}

function readSeed() {
  let data;
  try {
    const bytes = fs.readFileSync(SEED_FILE);
    if (bytes.length > 1024 * 1024) fail('SEED_FILE');
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch { fail('SEED_FILE'); }
  if (!data || Array.isArray(data) || typeof data !== 'object'
    || Object.keys(data).some(key => !ROOT_KEYS.includes(key))
    || data.environment !== 'development' || data.database !== 'cwie_system'
    || typeof data.ready_for_import !== 'boolean'
    || (data.note !== undefined && typeof data.note !== 'string')
    || (data.email_pattern !== undefined && typeof data.email_pattern !== 'string')) fail('SEED_METADATA');
  if (!Array.isArray(data.staff) || !data.staff.length) fail('SEED_ROWS');
  const emails = new Set(), identities = new Set();
  const text = (value, limit) => typeof value === 'string' && value.trim() === value
    && value.length >= 1 && value.length <= limit && !/[\x00-\x1f\x7f-\x9f]/.test(value);
  const staff = data.staff.map(row => {
    if (!row || Array.isArray(row) || typeof row !== 'object' || Object.keys(row).some(key => !ROW_KEYS.includes(key))) fail('SEED_ROWS');
    if (!Object.entries(TEXT_LIMITS).every(([key, limit]) => text(row[key], limit))
      || ENGLISH_FIELDS.some(key => row[key] != null && !text(row[key], 255))
      || (row.position !== undefined && !text(row.position, 255))
      || typeof row.email !== 'string' || row.email !== normalizeEmail(row.email)
      || !text(row.email, 254) || row.email.length < 3
      || row.status !== 'active' || row.email_verified !== false
      || row.proposed_role !== 'department_staff') fail('SEED_VALUES');
    const identity = identityKey(row);
    if (emails.has(row.email) || identities.has(identity)) fail('SEED_DUPLICATE');
    emails.add(row.email); identities.add(identity);
    // Email syntax is validated by the existing Model before any DB access.
    // Do not infer an institution/domain policy or store draft/role metadata.
    const values = Object.fromEntries([...Object.keys(TEXT_LIMITS), 'email'].map(key => [key, row[key]]));
    for (const key of ENGLISH_FIELDS) if (row[key] != null) values[key] = row[key].toUpperCase();
    if (row.position !== undefined) values.position = row.position;
    return { ...values, is_active: true };
  });
  return { staff, ready: data.ready_for_import };
}

function actorModels(db) {
  return Object.fromEntries(ACTORS.map(([name, file]) => [name, require(`../models/${file}.model`)(db)]));
}

async function validateStaff(rows, { credentials = true } = {}) {
  try {
    // Staff requires a password_hash. Preview checks seed fields only; Apply
    // runs full Model validation and its existing bcrypt hook before INSERT.
    for (const row of rows) await row.validate(credentials ? {} : { skip: ['password', 'password_hash'] });
  } catch { fail('MODEL'); }
}

async function planStaff(models, staff, transaction) {
  const departments = [...new Set(staff.map(row => row.department))];
  const teachers = await models.Teacher.findAll({
    attributes: ['department'], where: { department: { [Op.in]: departments } }, transaction, raw: true,
  });
  const existingDepartments = new Set(teachers.map(row => row.department));
  if (departments.some(department => !existingDepartments.has(department))) fail('DEPARTMENT');
  const emails = staff.map(row => row.email);
  const emailMatch = field => where(fn('lower', fn('btrim', col(field))), { [Op.in]: emails });
  for (const [name] of ACTORS) {
    if (name === 'DepartmentStaff') continue;
    const matches = await models[name].findAll({
      attributes: ['id'],
      where: name === 'Company' ? { [Op.or]: [emailMatch('email'), emailMatch('normalized_email')] } : emailMatch('email'),
      transaction, limit: 1, raw: true,
    });
    if (matches.length) fail('CONFLICT');
  }
  const existing = await models.DepartmentStaff.findAll({
    attributes: ['id', ...Object.keys(TEXT_LIMITS), 'email', 'position', 'is_active'], transaction, raw: true,
  });
  const pending = [];
  let skipped = 0;
  for (const values of staff) {
    const matches = existing.filter(row => normalizeEmail(row.email) === values.email || identityKey(row) === identityKey(values));
    if (!matches.length) { pending.push(values); continue; }
    const row = matches[0];
    // Preserve editable position/English names on existing accounts. Only the
    // operator-owned SQL fills their NULL/blank profile fields, never Seeder.
    const fields = [...Object.keys(TEXT_LIMITS), 'is_active'];
    if (matches.length !== 1 || normalizeEmail(row.email) !== values.email || fields.some(key => row[key] !== values[key])) fail('CONFLICT');
    // Never reactivate, reset credentials, update profiles or touch grants.
    skipped += 1;
  }
  return { pending, skipped };
}

async function main(args = process.argv.slice(2)) {
  const { apply } = options(args);
  const seed = readSeed();
  if (apply && !seed.ready) fail('NOT_READY');
  if (apply && (!process.stdin.isTTY || !process.stdout.isTTY)) fail('TERMINAL');
  const db = localConnection();
  let transaction, password, repeated;
  const prepared = [];
  try {
    const models = actorModels(db);
    await validateStaff(seed.staff.map(values => models.DepartmentStaff.build(values)), { credentials: false });
    await preflight(db);
    if (apply) {
      const { hidden } = require('./bootstrapSuperAdmin');
      password = await hidden('Local development staff password (hidden): ');
      repeated = await hidden('Confirm password (hidden): ');
      if (!password || password !== repeated || password.trim() !== password
        || /[\x00-\x1f\x7f-\x9f]/.test(password) || Buffer.byteLength(password, 'utf8') > 72) fail('PASSWORD');
      repeated = undefined;
    }
    // No write locks are held while waiting for hidden operator input.
    transaction = await db.transaction();
    if (!apply) await db.query('SET TRANSACTION READ ONLY', { transaction });
    await db.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s'; SET LOCAL search_path=public", { transaction });
    await preflight(db, transaction);
    if (apply) {
      await db.query('SELECT pg_advisory_xact_lock(63828018)', { transaction });
      const quote = name => db.getQueryInterface().queryGenerator.quoteIdentifier(name);
      const tables = ACTORS.map(([name]) => models[name].tableName).sort();
      await db.query(`LOCK TABLE ${tables.map(name => `public.${quote(name)}`).join(', ')} IN SHARE ROW EXCLUSIVE MODE`, { transaction });
    }
    const plan = await planStaff(models, seed.staff, transaction);
    if (apply) {
      for (const values of plan.pending) prepared.push(models.DepartmentStaff.build({ ...values, password }));
      await validateStaff(prepared); // All pending credentials validated before the first INSERT.
      for (const row of prepared) await row.save({ transaction });
      await transaction.commit();
    } else {
      await transaction.rollback();
    }
    console.log(JSON.stringify({
      mode: apply ? 'apply' : 'preview', records: seed.staff.length,
      would_create: apply ? 0 : plan.pending.length, created: apply ? plan.pending.length : 0,
      skipped: plan.skipped, ready_for_import: seed.ready, apply_blocked: !seed.ready,
      email_addresses: 'draft-unverified', roles_granted: 0,
      ...(apply ? {} : { note: 'Preview checks seed fields only; password validation occurs during apply, which rechecks conflicts under write locks.' }),
    }));
  } finally {
    password = repeated = undefined;
    for (const row of prepared) row.setDataValue('password', undefined);
    try { if (transaction && !transaction.finished) await transaction.rollback(); }
    finally { await db.close(); }
  }
}

if (require.main === module) main().catch(error => {
  const code = error instanceof SeedError ? error.code : 'OPERATION';
  console.error(`BLOCKED [${code}]: ${ERRORS[code]}`);
  process.exitCode = 1;
});
module.exports = { main };
