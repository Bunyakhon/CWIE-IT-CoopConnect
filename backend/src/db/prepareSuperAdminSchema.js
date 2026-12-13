// Fresh CWIE schema/account tools use Models/Registry, never legacy SQL files.
const path = require('node:path');
const { Sequelize, QueryTypes } = require('sequelize');
require('dotenv').config({ path: path.join(__dirname, '../../.env'), quiet: true });
const { databaseEnvironment } = require('../config/env');
const { requireDevelopment } = require('./developmentTarget');
function localConnection() {
  const config = databaseEnvironment();
  const db = new Sequelize(config.database, config.username, config.password, {
    dialect: 'postgres', host: config.host, port: config.port, logging: false,
    dialectOptions: { connectionTimeoutMillis: 5000 }, pool: { acquire: 10000 },
  });
  requireDevelopment(db);
  return db;
}
async function preflight(db, transaction) {
  requireDevelopment(db);
  const [row] = await db.query(`SELECT current_database() AS database,current_schema() AS schema,
    current_setting('server_version_num')::int AS version,pg_is_in_recovery() AS recovery`,
  { type: QueryTypes.SELECT, transaction });
  if (row.database !== 'cwie_system' || row.schema !== 'public' || row.version < 160000
    || row.version >= 170000 || row.recovery) throw Error('CWIE development target mismatch');
  return row;
}
async function preservedAccounts(db, transaction) {
  const result = {};
  for (const table of ['students', 'teachers', 'department_staffs', 'student_profiles', 'student_files', 'google_identities']) {
    const [row] = await db.query(`SELECT count(*)::int AS count,md5(COALESCE(string_agg(md5(t::text),'' ORDER BY id),'')) AS fingerprint FROM public.${table} t`, { type: QueryTypes.SELECT, transaction });
    result[table] = row;
  }
  return result;
}
module.exports = { localConnection, preflight, preservedAccounts };
