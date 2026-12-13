// pg_get_triggerdef() is a deparser: event order and qualification depend on
// PostgreSQL/search_path. Compare the bound catalog properties, not its text.
const eventBits = { INSERT: 4, DELETE: 8, UPDATE: 16, TRUNCATE: 32 };
const timingBits = { BEFORE: 2, AFTER: 0, 'INSTEAD OF': 64 };
const identifier = '[a-z_][a-z0-9_$]*';
const event = '(?:INSERT|DELETE|UPDATE|TRUNCATE)';
const definitionPattern = new RegExp(
  `^CREATE\\s+TRIGGER\\s+(${identifier})\\s+(BEFORE|AFTER|INSTEAD\\s+OF)\\s+`
  + `(${event}(?:\\s+OR\\s+${event})*)\\s+ON\\s+(${identifier})\\.(${identifier})\\s+`
  + `FOR\\s+EACH\\s+(ROW|STATEMENT)\\s+EXECUTE\\s+(?:FUNCTION|PROCEDURE)\\s+`
  + `(${identifier})\\.(${identifier})\\s*\\(\\s*\\)\\s*;?$`, 'i'
);

function parseTriggerContract(item) {
  const fail = reason => { throw new Error(`Invalid trigger contract: ${item.table_name}.${item.name}: ${reason}`); };
  const match = typeof item.definition === 'string' && definitionPattern.exec(item.definition.trim());
  // Only the plain, schema-qualified, zero-argument definitions used by the
  // initialization registry are supported. Never discard unrecognized clauses.
  if (!match) fail('unsupported SQL; expected a schema-qualified plain trigger with no function arguments');
  const [, name, timingSql, eventsSql, tableSchema, tableName, levelSql, functionSchema, functionName] = match;
  const timing = timingSql.toUpperCase().replace(/\s+/g, ' ');
  const events = eventsSql.toUpperCase().split(/\s+OR\s+/);
  const row = levelSql.toUpperCase() === 'ROW';
  if (new Set(events).size !== events.length) fail('duplicate events');
  if ((row && events.includes('TRUNCATE')) || (timing === 'INSTEAD OF' && !row)) fail('invalid event/timing/level combination');
  if (tableSchema.toLowerCase() !== 'public' || tableName.toLowerCase() !== item.table_name || name.toLowerCase() !== item.name) {
    fail('table schema/name or trigger name differs from registry metadata');
  }
  const type = events.reduce((bits, name) => bits | eventBits[name], timingBits[timing] | (row ? 1 : 0));
  if ((item.type !== undefined && item.type !== type) || (item.fn !== undefined && item.fn !== functionName.toLowerCase())) {
    fail('event bits or function name differs from registry metadata');
  }
  return {
    table_schema: tableSchema.toLowerCase(), table_name: tableName.toLowerCase(), name: name.toLowerCase(), type,
    function_schema: functionSchema.toLowerCase(), function_name: functionName.toLowerCase(), enabled: 'O',
    no_arguments: true, all_columns: true, unconditional: true, not_constraint: true,
    no_transition_tables: true, not_partition_clone: true, function_is_trigger: true,
  };
}

const triggerCatalogSql = `SELECT n.nspname AS table_schema,c.relname AS table_name,t.tgname AS name,
  t.tgtype::integer AS type,fn.nspname AS function_schema,p.proname AS function_name,t.tgenabled AS enabled,
  (t.tgnargs=0 AND pg_catalog.octet_length(t.tgargs)=0) AS no_arguments,
  (t.tgattr::text='') AS all_columns,(t.tgqual IS NULL) AS unconditional,
  (t.tgconstraint=0 AND t.tgconstrrelid=0 AND NOT t.tgdeferrable AND NOT t.tginitdeferred) AS not_constraint,
  (t.tgoldtable IS NULL AND t.tgnewtable IS NULL) AS no_transition_tables,
  (t.tgparentid=0) AS not_partition_clone,
  (p.pronargs=0 AND p.prokind='f' AND NOT p.proretset AND p.prorettype='pg_catalog.trigger'::pg_catalog.regtype) AS function_is_trigger,
  pg_catalog.pg_get_triggerdef(t.oid,false) AS definition
  FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
  JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid JOIN pg_catalog.pg_namespace fn ON fn.oid=p.pronamespace
  WHERE n.nspname='public' AND NOT t.tgisinternal`;

function triggerDifferences(item, actual) {
  const expected = parseTriggerContract(item);
  if (!actual) return ['trigger is missing'];
  return Object.entries(expected).filter(([key, value]) => actual[key] !== value)
    .map(([key, value]) => `${key}: expected ${JSON.stringify(value)}, actual ${JSON.stringify(actual[key])}`);
}

module.exports = { parseTriggerContract, triggerCatalogSql, triggerDifferences };
