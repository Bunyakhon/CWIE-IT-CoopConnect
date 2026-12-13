const { QueryTypes } = require('sequelize');
const { fail } = require('./studentPlacementAccess');
// Active additive Week 2 tables. The former filename is kept for compatibility;
// catalog checks never mutate schema and remain closed on missing/drifted tables.
const DEFINITIONS = Object.freeze({
  work_location: {
    table: 'coop_work_locations', code: 'WORK_LOCATION_SCHEMA_NOT_READY',
    columns: { id: ['uuid', true], student_id: ['uuid', true], coop_request_id: ['uuid', false], address: ['text', false], address_components: ['jsonb', false], google_maps_url: ['text', true], version: ['integer', true], created_at: ['timestamp with time zone', true], updated_at: ['timestamp with time zone', true] },
    checks: require('../models/placement.schema').checks.coop_work_locations,
  },
  recommendation: {
    table: 'company_recommendations', code: 'RECOMMENDATION_SCHEMA_NOT_READY',
    columns: { id: ['uuid', true], coop_request_id: ['uuid', true], company_id: ['uuid', true], recommendation: ['text', true], reason: ['text', true], version: ['integer', true], publication_consent: ['boolean', true], consented_at: ['timestamp with time zone', false], moderation_status: ['text', true], approved_version: ['integer', false], moderated_at: ['timestamp with time zone', false], created_at: ['timestamp with time zone', true], updated_at: ['timestamp with time zone', true] },
    checks: {
      recommendations_version_check: '(version > 0)',
      recommendations_value_check: "(recommendation = ANY (ARRAY['recommended'::text, 'not_recommended'::text, 'unsure'::text]))",
      ...require('./placementReadinessExpected').recommendation,
    },
  },
});
async function schemaReady(m, kind, transaction) {
  if (kind === 'work_location') return require('./workLocationSchema').workLocationReady(m, transaction, DEFINITIONS.work_location);
  const spec = DEFINITIONS[kind];
  if (!spec) throw Error('Unknown placement schema candidate');
  const select = (sql, bind = {}) => m.sequelize.query(sql, { bind, type: QueryTypes.SELECT, transaction });
  const [table] = await select("SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=$table AND c.relkind='r'", { table: spec.table });
  if (!table) return false;
  const columns = await select("SELECT a.attname name,format_type(a.atttypid,a.atttypmod) type,a.attnotnull required,pg_get_expr(d.adbin,d.adrelid) default_sql FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=$oid::oid AND a.attnum>0 AND NOT a.attisdropped", { oid: table.oid });
  if (columns.length !== Object.keys(spec.columns).length || columns.some(c => !spec.columns[c.name] || spec.columns[c.name][0] !== c.type || spec.columns[c.name][1] !== c.required)) return false;
  if (columns.some(c => c.default_sql !== (['created_at', 'updated_at'].includes(c.name) ? 'CURRENT_TIMESTAMP' : c.name === 'version' ? '1' : c.name === 'publication_consent' ? 'false' : c.name === 'moderation_status' ? "'private'::text" : null))) return false;
  const constraints = await select(`SELECT c.conname name,c.contype type,c.convalidated valid,c.confdeltype on_delete,c.confupdtype on_update,
    c.confrelid='public.coop_requests'::regclass request_fk,
    ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num ORDER BY k.ord) columns,
    ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num ORDER BY k.ord) targets,
    pg_get_expr(c.conbin,c.conrelid) expression FROM pg_constraint c WHERE c.conrelid=$oid::oid`, { oid: table.oid });
  const has = (type, column) => constraints.some(c => c.type === type && c.valid && c.columns.length === 1 && c.columns[0] === column);
  if (constraints.length !== Object.keys(spec.checks).length + (kind === 'recommendation' ? 4 : 3)) return false;
  if (!has('p', 'id') || !has('u', 'coop_request_id') || !constraints.some(c => c.type === 'f' && c.valid && c.request_fk && c.on_delete === 'r' && c.on_update === 'c'
    && c.columns.join(',') === 'coop_request_id' && c.targets.join(',') === 'id')) return false;
  if (!Object.entries(spec.checks).every(([name, expression]) => constraints.some(c => c.name === name && c.type === 'c' && c.valid && c.expression === expression))) return false;
  if (kind === 'recommendation') {
    const [company] = await select("SELECT count(*)::int count FROM pg_constraint c WHERE conrelid=$oid::oid AND contype='f' AND convalidated AND confrelid='public.companies'::regclass AND confdeltype='r' AND confupdtype='c' AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=$oid::oid AND attname='company_id')]::smallint[] AND confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.companies'::regclass AND attname='id')]::smallint[]", {oid:table.oid});
    return company.count === 1 && await require('./recommendationModerationSchema').moderationReady(m, transaction);
  }
  return true;
}
async function requireSchema(m, kind, transaction) {
  if (!await schemaReady(m, kind, transaction)) fail(503, DEFINITIONS[kind].code, kind === 'work_location'
    ? 'ยังไม่เปิดใช้สถานที่ปฏิบัติงาน รอการตรวจรับและติดตั้งโครงสร้างข้อมูล' : 'ยังไม่เปิดใช้ความคิดเห็น รอการตรวจรับและติดตั้งโครงสร้างข้อมูล');
}
module.exports = { DEFINITIONS, schemaReady, requireSchema };
