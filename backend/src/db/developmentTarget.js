// Shared target guard only; importing it never loads models or schema tools.
const fs = require('node:fs');
const isDisposableDatabase = name => typeof name === 'string' && /^cwie_disposable_[a-z0-9_]{1,40}$/.test(name);
function requireDevelopment(sequelize, env = process.env, { allowDisposable = false } = {}) {
  const config = sequelize.config;
  if (env.NODE_ENV !== 'development' || sequelize.getDialect() !== 'postgres'
    || !(config.database === 'cwie_system' || allowDisposable && isDisposableDatabase(config.database))
    || Number(config.port) !== 5432
    || !(['localhost', '127.0.0.1', '::1'].includes(config.host)
      || config.host === 'postgres' && fs.existsSync('/.dockerenv'))) {
    throw new Error('A confirmed local development PostgreSQL target is required');
  }
}
module.exports = { requireDevelopment, isDisposableDatabase };
