const { QueryTypes } = require('sequelize');

// Compare boolean structure, preserving grouping and quoted contents. Only the
// known text casts/LIKE spelling from PG16's deparser are normalized in atoms.
function checkShape(sql) {
  sql = sql.trim();
  function scan(text, visit) {
    let depth = 0, quoted = false;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === "'") { if (quoted && text[i + 1] === "'") { i++; continue; } quoted = !quoted; }
      if (quoted) continue;
      if (text[i] === '(') depth++;
      if (text[i] === ')') depth--;
      if (visit(i, depth) === false) return false;
    }
    return true;
  }
  while (sql[0] === '(' && sql.at(-1) === ')' && scan(sql, (i, depth) => !(depth === 0 && i < sql.length - 1))) sql = sql.slice(1, -1).trim();
  for (const operator of ['OR', 'AND']) {
    const cuts = []; scan(sql, (i, depth) => { if (depth === 0 && new RegExp(`^\\b${operator}\\b`, 'i').test(sql.slice(i)) && (i === 0 || /[\s)]/.test(sql[i - 1]))) cuts.push(i); });
    if (cuts.length) { let from = 0; const parts = cuts.map(i => { const part = checkShape(sql.slice(from, i)); from = i + operator.length; return part; }); parts.push(checkShape(sql.slice(from))); return [operator, ...parts]; }
  }
  return sql.split(/('(?:''|[^'])*')/u).map((part, i) => i % 2 ? part : part.toLowerCase().replace(/::text\b/gu, '').replace(/~~/gu, 'like').replace(/\s+/gu, '')).join('');
}
async function workLocationReady(m, transaction, spec) {
  const query = (sql, bind = {}) => m.sequelize.query(sql, { bind, type: QueryTypes.SELECT, transaction });
  const [table] = await query("SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='coop_work_locations' AND c.relkind='r'");
  if (!table) return false;
  const columns = await query('SELECT a.attname::text name,format_type(a.atttypid,a.atttypmod) type,a.attnotnull required,pg_get_expr(d.adbin,d.adrelid) default_sql FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=$oid::oid AND a.attnum>0 AND NOT a.attisdropped', { oid: table.oid });
  if (!Object.entries(spec.columns).every(([name, [type, required]]) => columns.some(c => c.name === name && c.type === type && c.required === required))) return false;
  // Inserts rely on these defaults; unrelated extra columns/defaults are allowed.
  if (!columns.filter(c => ['created_at','updated_at'].includes(c.name)).every(c => /^(?:CURRENT_TIMESTAMP(?:\(6\))?|now\(\))$/i.test(c.default_sql || ''))) return false;
  const constraints = await query(`SELECT c.conname name,c.contype type,c.convalidated valid,c.confdeltype on_delete,c.confupdtype on_update,c.confrelid::regclass::text target,
    ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num ORDER BY k.ord) columns,
    ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num ORDER BY k.ord) targets,
    pg_get_expr(c.conbin,c.conrelid) expression FROM pg_constraint c WHERE c.conrelid=$oid::oid`, { oid:table.oid });
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const has = (type, fields) => constraints.some(c => c.type === type && c.valid && same(c.columns, fields));
  const fk = (fields, target, targets) => constraints.some(c => c.type === 'f' && c.valid && c.on_delete === 'r' && c.on_update === 'c' && ['public.' + target, target].includes(c.target) && same(c.columns, fields) && same(c.targets, targets));
  if (!has('p',['id']) || !fk(['student_id'],'students',['id']) || !fk(['coop_request_id'],'coop_requests',['id']) || !fk(['coop_request_id','student_id'],'coop_requests',['id','student_id'])) return false;
  if (!Object.entries(spec.checks).every(([name, expression]) => constraints.some(c => c.type === 'c' && c.valid && c.name === name && same(checkShape(c.expression), checkShape(expression))))) return false;
  const indexes = await query(`SELECT i.indisunique AS is_unique,i.indisvalid valid,i.indisready ready,pg_get_expr(i.indpred,i.indrelid) predicate,
    ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.num ORDER BY k.ord) columns FROM pg_index i WHERE i.indrelid=$oid::oid`, {oid:table.oid});
  // Fresh schemas declare the request key as a unique index, not a UNIQUE
  // constraint. Both forms have a backing index with the same integrity.
  return indexes.some(i => i.is_unique && i.valid && i.ready && same(i.columns,['coop_request_id']) && !i.predicate)
    && indexes.some(i => i.is_unique && i.valid && i.ready && same(i.columns,['student_id']) && i.predicate && same(checkShape(i.predicate),checkShape('coop_request_id IS NULL')));
}
module.exports = { workLocationReady };
