// Explicit local-development provisioning from operator-owned private input.
// Importing this module never opens a connection or starts provisioning.
const fs = require('node:fs');
const path = require('node:path');
const { Op, fn, col, where } = require('sequelize');
const { localConnection, preflight } = require('../db/prepareSuperAdminSchema');

const SEED_FILE = path.join(__dirname, 'data/teachers.seed.local.json');
const TEXT_FIELDS = ['academic_title', 'first_name', 'last_name', 'department'];
const ENGLISH_FIELDS = ['first_name_en', 'last_name_en'];
const ROW_KEYS = [...TEXT_FIELDS, ...ENGLISH_FIELDS, 'email', 'position', 'status', 'email_verified', 'proposed_role'];
const ROOT_KEYS = ['teachers', 'ready_for_import', 'environment', 'database', 'email_pattern', 'note', 'development_initial_password'];
// Include all account/contact actors, not only the unified-login actors.
const ACTORS = [
  ['Company', 'company'], ['DepartmentStaff', 'departmentStaff'], ['Mentor', 'mentor'],
  ['Student', 'student'], ['SuperAdmin', 'superAdmin'], ['Teacher', 'teacher'],
];
const ERRORS = Object.freeze({
  ARGUMENTS: 'Use preview (no arguments or --preview), or --apply --confirm=cwie_system.',
  SEED_FILE: 'Private seed JSON is missing, unreadable, invalid UTF-8 or invalid JSON.',
  SEED_METADATA: 'Seed metadata must identify development/cwie_system and the supported format.',
  SEED_ROWS: 'Seed must contain exactly 23 Teacher records with supported fields.',
  SEED_VALUES: 'A seed record has invalid text, email format, status or draft metadata.',
  SEED_DUPLICATE: 'Seed contains a duplicate email or Teacher name.',
  NOT_READY: 'Seed ready_for_import is false. Review the private input before marking it ready; apply is blocked.',
  TERMINAL: 'Apply requires an interactive terminal for hidden password input and confirmation.',
  PASSWORD: 'Password input must match, contain no surrounding/control whitespace and fit within 72 UTF-8 bytes. Teacher Model validation also applies.',
  CONFLICT: 'An email belongs to another actor, a Teacher identity differs, or multiple existing accounts match. No accounts were inserted.',
  MODEL: 'Teacher Model validation rejected a record. No field values are displayed.',
  OPERATION: 'Provisioning failed or its commit outcome is unconfirmed. Check the development target/schema, then run preview before retrying. No SQL or private details are displayed.',
});
class SeedError extends Error {
  constructor(code) { super(ERRORS[code]); this.code = code; }
}
const fail = code => { throw new SeedError(code); };
const normalizeEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const identityKey = row => JSON.stringify([row.first_name.trim().normalize('NFC'), row.last_name.trim().normalize('NFC')]);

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
    || typeof data.ready_for_import !== 'boolean' || typeof data.email_pattern !== 'string'
    || (data.note !== undefined && typeof data.note !== 'string')) fail('SEED_METADATA');
  if (!Array.isArray(data.teachers) || data.teachers.length !== 23) fail('SEED_ROWS');
  const emails = new Set(), identities = new Set();
  const text = value => typeof value === 'string' && value.trim() === value && value.length >= 1
    && value.length <= 255 && !/[\x00-\x1f\x7f-\x9f]/.test(value);
  const teachers = data.teachers.map(row => {
    if (!row || Array.isArray(row) || typeof row !== 'object' || Object.keys(row).some(key => !ROW_KEYS.includes(key))) fail('SEED_ROWS');
    if (!TEXT_FIELDS.every(key => text(row[key]))
      || ENGLISH_FIELDS.some(key => row[key] != null && !text(row[key]))
      || (row.position !== undefined && !text(row.position))
      || typeof row.email !== 'string' || row.email !== normalizeEmail(row.email)
      || row.email.length > 254 || !/^[a-z]+\.[a-z]@itm\.kmutnb\.ac\.th$/.test(row.email)
      || row.status !== 'active' || row.email_verified !== false
      || !['teacher', 'super_admin', 'department_head'].includes(row.proposed_role)) fail('SEED_VALUES');
    const identity = identityKey(row);
    if (emails.has(row.email) || identities.has(identity)) fail('SEED_DUPLICATE');
    emails.add(row.email); identities.add(identity);
    // Explicit allowlist: draft metadata, proposed roles and any legacy password
    // metadata are never passed to a Model. Never infer program/major/roles.
    const values = Object.fromEntries([...TEXT_FIELDS, 'email'].map(key => [key, row[key]]));
    // The existing Teacher profile/Model contract stores English names uppercase.
    for (const key of ENGLISH_FIELDS) if (row[key] != null) values[key] = row[key].toUpperCase();
    if (row.position !== undefined) values.position = row.position;
    return { ...values, status: row.status, is_department_head: false };
  });
  return { teachers, ready: data.ready_for_import, credentialMetadataIgnored: Object.hasOwn(data, 'development_initial_password') };
}

function actorModels(db) {
  // Define only the models needed here; do not import the application bootstrap,
  // association registration, mail/OAuth services or any schema installer.
  return Object.fromEntries(ACTORS.map(([name, file]) => [name, require(`../models/${file}.model`)(db)]));
}

async function validateTeachers(rows) {
  try { for (const row of rows) await row.validate(); }
  catch { fail('MODEL'); }
}

async function planTeachers(models, teachers, transaction) {
  const emails = teachers.map(row => row.email);
  const emailMatch = field => where(fn('lower', fn('btrim', col(field))), { [Op.in]: emails });
  // Any cross-actor match is a conflict, including inactive/archived records.
  for (const [name] of ACTORS) {
    if (name === 'Teacher') continue;
    const matches = await models[name].findAll({
      attributes: ['id'],
      where: name === 'Company' ? { [Op.or]: [emailMatch('email'), emailMatch('normalized_email')] } : emailMatch('email'),
      transaction, limit: 1, raw: true,
    });
    if (matches.length) fail('CONFLICT');
  }
  // Inspect names as well as emails: a changed email must not create a second
  // account. Compare the small local Teacher roster in JS so both sides use
  // the same Unicode/whitespace identity normalization; never print it.
  const existing = await models.Teacher.findAll({
    attributes: ['id', ...TEXT_FIELDS, 'email', 'position', 'status'],
    transaction, raw: true,
  });
  const pending = [];
  let skipped = 0;
  for (const teacher of teachers) {
    const matches = existing.filter(row => normalizeEmail(row.email) === teacher.email || identityKey(row) === identityKey(teacher));
    if (!matches.length) { pending.push(teacher); continue; }
    const row = matches[0];
    // Position is editable profile data, never identity or authorization. Leave
    // existing values untouched; the separate private SQL fills blank fields.
    const fields = [...TEXT_FIELDS, 'status'];
    if (matches.length !== 1 || normalizeEmail(row.email) !== teacher.email || fields.some(key => row[key] !== teacher[key])) fail('CONFLICT');
    // Passwords, profile, head flags and existing administrator memberships are
    // never updated, even after a later explicit role grant or password change.
    // English names are profile data too; existing accounts use the separate
    // operator-owned SQL that fills only NULL/blank fields.
    skipped += 1;
  }
  return { pending, skipped };
}

async function main(args = process.argv.slice(2)) {
  const { apply } = options(args);
  const seed = readSeed(); // Validate every input record before any DB access.
  if (apply && !seed.ready) fail('NOT_READY');
  if (apply && (!process.stdin.isTTY || !process.stdout.isTTY)) fail('TERMINAL');
  const db = localConnection(); // Reuses NODE_ENV/DB/host/port guards; logging off.
  let transaction, password, repeated;
  const prepared = [];
  try {
    const models = actorModels(db);
    await validateTeachers(seed.teachers.map(values => models.Teacher.build(values)));
    await preflight(db);
    // Never hold database write locks while waiting for operator input.
    if (apply) {
      const { hidden } = require('./bootstrapSuperAdmin');
      password = await hidden('Local development Teacher password (hidden): ');
      repeated = await hidden('Confirm password (hidden): ');
      if (!password || password !== repeated || password.trim() !== password
        || /[\x00-\x1f\x7f-\x9f]/.test(password) || Buffer.byteLength(password, 'utf8') > 72) fail('PASSWORD');
      repeated = undefined;
    }
    transaction = await db.transaction();
    if (!apply) await db.query('SET TRANSACTION READ ONLY', { transaction });
    await db.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s'; SET LOCAL search_path=public", { transaction });
    await preflight(db, transaction);
    if (apply) {
      // Share the existing provisioning advisory lock. Table locks additionally
      // stop writers that do not use it: per-table email UNIQUE alone cannot
      // prevent a concurrent same-email insertion in another actor table.
      await db.query('SELECT pg_advisory_xact_lock(63828018)', { transaction });
      const quote = name => db.getQueryInterface().queryGenerator.quoteIdentifier(name);
      const tables = ACTORS.map(([name]) => models[name].tableName).sort();
      await db.query(`LOCK TABLE ${tables.map(name => `public.${quote(name)}`).join(', ')} IN SHARE ROW EXCLUSIVE MODE`, { transaction });
    }
    const plan = await planTeachers(models, seed.teachers, transaction);
    if (apply) {
      for (const values of plan.pending) prepared.push(models.Teacher.build({ ...values, password }));
      // Teacher's existing beforeValidate hook hashes with bcrypt. Validate ALL
      // pending accounts before the first INSERT; save retains Model validation.
      await validateTeachers(prepared);
      for (const row of prepared) await row.save({ transaction });
      await transaction.commit();
    } else {
      await transaction.rollback();
    }
    console.log(JSON.stringify({
      mode: apply ? 'apply' : 'preview', records: seed.teachers.length,
      would_create: apply ? 0 : plan.pending.length, created: apply ? plan.pending.length : 0,
      skipped: plan.skipped, ready_for_import: seed.ready, apply_blocked: !seed.ready,
      credential_metadata_ignored: seed.credentialMetadataIgnored,
      email_addresses: 'draft-unverified', roles_granted: 0,
      ...(apply ? {} : { note: 'Preview is advisory; apply rechecks all conflicts under write locks.' }),
    }));
  } finally {
    password = repeated = undefined;
    for (const row of prepared) row.setDataValue('password', undefined);
    try { if (transaction && !transaction.finished) await transaction.rollback(); }
    finally { await db.close(); }
  }
}

if (require.main === module) main().catch(error => {
  // Never print raw Model/driver errors, rows, file contents, emails or hashes.
  const code = error instanceof SeedError ? error.code : 'OPERATION';
  console.error(`BLOCKED [${code}]: ${ERRORS[code]}`);
  process.exitCode = 1;
});
// Pure input validation shared with the explicit, separately confirmed Admin
// bootstrap. Reading the seed never provisions a Teacher or grants a role.
module.exports = { main, readSeed };
