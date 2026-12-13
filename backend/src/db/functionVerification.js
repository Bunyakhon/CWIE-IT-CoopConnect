// Strict contracts for the registry's zero-argument PL/pgSQL functions.
// Preserve literals and grouping; only Windows line endings and outer body
// whitespace are normalized. This module never connects to a database.
function normalizeBody(value) {
  // Current contracts contain no multiline literals. If a quoted region spans
  // lines (including an unfamiliar future body), preserve ALL bytes instead of
  // normalizing a potentially meaningful literal/identifier. Fail closed on a
  // textual mismatch; never use global whitespace/cast removal for functions.
  if (/\\['"]/.test(value)) return value.trim();
  const quoted = value.match(/'(?:''|[^'])*'|"(?:""|[^"])*"|\$(\w*)\$[\s\S]*?\$\1\$/g) || [];
  return quoted.some(part => /[\r\n]/.test(part)) ? value.trim() : value.replace(/\r\n/g, '\n').trim();
}
function functionContract(item) {
  const match = /^CREATE(?: OR REPLACE)? FUNCTION public\.([a-z_][a-z_0-9]*)\(\)\s+RETURNS (trigger|text)\s+LANGUAGE plpgsql\s*(STABLE\s*)?(SET search_path(?:=pg_catalog,public| TO 'pg_catalog')\s*)?AS (\$[a-z_0-9]*\$)([\s\S]*)\5\s*;?\s*$/i.exec(item.definition.trim());
  if (!match || match[1] !== item.name) throw new Error(`Unsupported function contract: ${item.name}`);
  return { body: normalizeBody(match[6]), result: match[2].toLowerCase(), volatility: match[3] ? 's' : 'v',
    configuration: !match[4] ? [] : [match[4].includes('=') ? 'search_path=pg_catalog, public' : 'search_path=pg_catalog'] };
}
const functionCatalogSql = `SELECT p.proname AS name, p.prosrc AS body, l.lanname AS language,
  pg_get_function_result(p.oid) AS result, p.provolatile AS volatility,
  p.prosecdef AS security_definer, p.proisstrict AS strict, p.proleakproof AS leakproof,
  p.proparallel AS parallel, p.prokind AS kind, p.proretset AS returns_set,
  p.procost AS cost, p.prorows AS rows_estimate, p.prosupport::regproc::text AS support_function,
  COALESCE(p.proconfig, ARRAY[]::text[]) AS configuration
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
  WHERE n.nspname='public' AND p.pronargs=0`;
function functionDifferences(item, actual) {
  const expected = functionContract(item);
  if (!actual) return ['missing zero-argument function'];
  const differences = [];
  for (const [key, value] of Object.entries({ language: 'plpgsql', result: expected.result, volatility: expected.volatility,
    security_definer: false, strict: false, leakproof: false, parallel: 'u', kind: 'f', returns_set: false,
    cost: 100, rows_estimate: 0, support_function: '-' })) {
    if (actual[key] !== value) differences.push(key);
  }
  if (JSON.stringify(actual.configuration) !== JSON.stringify(expected.configuration)) differences.push('configuration');
  if (typeof actual.body !== 'string' || normalizeBody(actual.body) !== expected.body) differences.push('body');
  return differences;
}
module.exports = { functionContract, functionCatalogSql, functionDifferences };
