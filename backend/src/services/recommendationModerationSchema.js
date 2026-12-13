const { QueryTypes } = require('sequelize');
async function moderationReady(m, transaction) {
  const select = (sql, bind={})=>m.sequelize.query(sql,{bind,type:QueryTypes.SELECT,transaction});
  const [table]=await select("SELECT to_regclass('public.company_recommendation_reviews')::oid oid"); if(!table.oid)return false;
  const columns=await select("SELECT a.attname name,format_type(a.atttypid,a.atttypmod) type,a.attnotnull required,pg_get_expr(d.adbin,d.adrelid) default_sql FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=$oid::oid AND a.attnum>0 AND NOT a.attisdropped",{oid:table.oid});
  const expected={id:['uuid',true],recommendation_id:['uuid',true],revision:['integer',true],department_staff_id:['uuid',false],super_admin_id:['uuid',false],decision:['text',true],reason:['text',false],created_at:['timestamp with time zone',true]};
  if(columns.length!==8||columns.some(c=>!expected[c.name]||c.type!==expected[c.name][0]||c.required!==expected[c.name][1]))return false;
  if(columns.some(c=>c.default_sql!==(c.name==='created_at'?'CURRENT_TIMESTAMP':null)))return false;
  const constraints=await select("SELECT conname name,contype type,convalidated valid,pg_get_constraintdef(oid,true) definition,pg_get_expr(conbin,conrelid) expression FROM pg_constraint WHERE conrelid=$oid::oid",{oid:table.oid});
  const expectedChecks=require('./placementReadinessExpected').reviews;
  if(Object.keys(expectedChecks).length!==3||constraints.length!==8||constraints.some(c=>!c.valid))return false;
  const required=['PRIMARY KEY (id)','UNIQUE (recommendation_id, revision)','FOREIGN KEY (recommendation_id) REFERENCES company_recommendations(id) ON UPDATE CASCADE ON DELETE RESTRICT','FOREIGN KEY (department_staff_id) REFERENCES department_staffs(id) ON UPDATE CASCADE ON DELETE RESTRICT','FOREIGN KEY (super_admin_id) REFERENCES super_admins(id) ON UPDATE CASCADE ON DELETE RESTRICT'];
  if(required.some(d=>!constraints.some(c=>c.definition===d)))return false;
  if(!Object.entries(expectedChecks).every(([n,e])=>constraints.some(c=>c.name===n&&c.type==='c'&&c.expression===e)))return false;
  const triggers=await select("SELECT tgname FROM pg_trigger WHERE tgrelid=$oid::oid AND NOT tgisinternal AND tgenabled='O'",{oid:table.oid});
  return ['recommendation_reviews_immutable','recommendation_reviews_no_truncate'].every(n=>triggers.some(t=>t.tgname===n));
}
module.exports={moderationReady};
