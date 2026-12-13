// Operator-owned fresh-development provisioning. No roster, default password,
// inferred department/head role or automatic administrator grant.
const readline = require('node:readline/promises');
const { localConnection, preflight } = require('../db/prepareSuperAdminSchema');
const { hidden } = require('./bootstrapSuperAdmin');
const { validatePassword } = require('./assignTeacherAdmin');
const policy = require('../services/superAdmin.policy');
async function main() {
  if (process.argv.length !== 2 || !process.stdin.isTTY || !process.stdout.isTTY) throw Error('Interactive terminal required');
  const db = localConnection();
  let password, repeated, terminal;
  try {
    await preflight(db);
    const Teacher = require('../models/teacher.model')(db);
    const models = { Teacher };
    for (const [name, file] of [['Student', 'student'], ['DepartmentStaff', 'departmentStaff'], ['SuperAdmin', 'superAdmin']]) {
      models[name] = require(`../models/${file}.model`)(db);
    }
    terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
    const values = {};
    for (const key of ['academic_title', 'first_name', 'last_name', 'email', 'department']) {
      values[key] = policy.text(await terminal.question(`${key} (approved institutional value): `), key, 255);
    }
    values.email = values.email.toLowerCase();
    const confirmation = await terminal.question('Create one Teacher in cwie_system? Type CREATE TEACHER: ');
    terminal.close(); terminal = undefined;
    if (confirmation !== 'CREATE TEACHER') { console.log('Cancelled; no account created'); return; }
    password = await hidden('Unique password (hidden; 14+ chars, maximum 72 UTF-8 bytes): ');
    repeated = await hidden('Confirm password (hidden): ');
    validatePassword(password, repeated);
    const result = await db.transaction(async transaction => {
      await db.query("SET LOCAL lock_timeout='5s'", { transaction });
      await db.query('SELECT pg_advisory_xact_lock(63828018)', { transaction });
      await preflight(db, transaction);
      for (const Model of Object.values(models)) {
        if (await Model.count({ where: { email: values.email }, transaction })) throw Error('Email already belongs to an actor');
      }
      const row = await Teacher.create({ ...values, password, status: 'active', is_department_head: false }, { transaction });
      return { created: true, teacher_id: row.id, role: 'teacher', admin_granted: false };
    });
    console.log(JSON.stringify(result));
  } finally { terminal?.close(); password = repeated = undefined; await db.close(); }
}
if (require.main === module) main().catch(() => {
  console.error('Teacher creation refused. Verify the approved identity, development target, schema and password policy. No sensitive details displayed.');
  process.exitCode = 1;
});
module.exports = { main };
