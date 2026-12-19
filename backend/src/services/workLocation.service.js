const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { QueryTypes } = require('sequelize');
const { object, uuid } = require('../validators/roleWorkflow.validator');
const { studentOwner, currentPlacement, fail } = require('./studentPlacementAccess');
const { schemaReady, requireSchema } = require('./placementCandidateSchema');
const { googleMapsUrl } = require('../validators/googleMapsUrl');
const { addressComponents, formatAddress } = require('../validators/workLocationAddress');
const PENDING_STATUSES = ['submitted', 'staff_review', 'advisor_review', 'department_head_review'];
function locationPayload(body) {
  object(body, ['request_id', 'context_request_id', 'location_id', 'google_maps_url', 'address', 'address_components', 'version']);
  if (body.request_id != null) uuid(body.request_id, 'request_id');
  if (!Object.hasOwn(body, 'location_id')) fail(409, 'WORK_LOCATION_CONTEXT_REQUIRED', 'กรุณาเปิดข้อมูลสถานที่ล่าสุดก่อนบันทึก ร่างยังอยู่');
  if (body.location_id != null) uuid(body.location_id, 'location_id');
  if (!Object.hasOwn(body, 'context_request_id')) fail(409, 'WORK_LOCATION_CONTEXT_REQUIRED', 'กรุณาเปิดข้อมูลสถานที่ล่าสุดก่อนบันทึก ร่างยังอยู่');
  if (body.context_request_id != null) uuid(body.context_request_id, 'context_request_id');
  if (!Number.isInteger(body.version) || body.version < 0 || body.version >= 2147483647) fail(400, 'WORK_LOCATION_VERSION_REQUIRED', 'กรุณาเปิดข้อมูลล่าสุดก่อนบันทึก');
  if ((body.version === 0) !== (body.location_id === null)) fail(409, 'WORK_LOCATION_CONFLICT', 'กรุณาเปิดข้อมูลสถานที่ล่าสุดก่อนบันทึก ร่างยังอยู่');
  if (body.address !== undefined && body.address !== null && (typeof body.address !== 'string' || [...body.address].length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(body.address))) fail(400, 'WORK_LOCATION_ADDRESS_INVALID', 'ที่อยู่เพิ่มเติมต้องไม่เกิน 2,000 ตัวอักษร');
  const components = body.address_components === undefined ? undefined : addressComponents(body.address_components);
  return { request_id: body.request_id ?? null, context_request_id: body.context_request_id ?? null, location_id: body.location_id, google_maps_url: googleMapsUrl(body.google_maps_url), address: components ? formatAddress(components) : body.address?.trim() || null, address_components: components, version: body.version };
}
function createWorkLocationService(m) {
  const select = (sql, bind, transaction) => m.sequelize.query(sql, { bind, transaction, type: QueryTypes.SELECT });
  const fields = 'id,coop_request_id,address,address_components,google_maps_url,version,created_at,updated_at';
  async function placementContext(studentId, tx) {
    const context = await currentPlacement(m, studentId, tx);
    const pending = context.state === 'no_placement' ? await currentPlacement(m, studentId, tx, false, PENDING_STATUSES) : null;
    return { context, pending, requestCompany: context.placement || pending?.placement };
  }
  async function projection(claims, tx, selectedRequest) {
    const { context, pending, requestCompany } = await placementContext(claims.id, tx);
    const rows = await select(`SELECT ${fields} FROM public.coop_work_locations WHERE student_id=$student AND (coop_request_id IS NULL OR coop_request_id=$request)`, {student:claims.id,request:context.placement?.id || null}, tx);
    const preliminary = rows.find(row => row.coop_request_id === null) || null, linked = rows.find(row => row.coop_request_id === context.placement?.id) || null;
    const location = selectedRequest === null ? preliminary : selectedRequest ? linked : linked || preliminary;
    // Pending requests supply display/defaults only. Linking still requires the
    // original approved-placement rule, and multiple candidates stay unselected.
    let company_address_defaults = null;
    if (!location && requestCompany) {
      const company = requestCompany.company_id && await m.Company.findByPk(requestCompany.company_id, {
        attributes: ['address_no', 'moo', 'province', 'district', 'subdistrict'], transaction: tx });
      company_address_defaults = company ? { address_components: { house_no: company.address_no || '', moo: company.moo || '',
        province: company.province || '', district: company.district || '', subdistrict: company.subdistrict || '' } }
        : { address: requestCompany.company_address || '', address_components: null };
    }
    return { ...context, request_company: pending?.placement || null,
      ...(pending?.state === 'ambiguous_placement' ? { message: 'มีคำร้องที่กำลังพิจารณาหลายรายการ กรุณาระบุสถานที่เบื้องต้นเอง ระบบยังไม่เลือกสถานประกอบการแทนคุณ' } : {}),
      company_address_defaults, location, preliminary_location:preliminary, linked_location:linked, location_mode:location?.coop_request_id ? 'linked' : 'preliminary',
      version:location?.version || 0, can_save:true, can_delete:!!location && location.coop_request_id === null,
      can_link:!!context.placement && !!preliminary && !linked };
  }
  async function lockOwner(claims, tx) {
    await studentOwner(m, claims, tx);
    // Serialize preliminary creation/linking with this student's concurrent edits.
    await select('SELECT id FROM public.students WHERE id=$student FOR UPDATE', {student:claims.id}, tx);
  }
  async function read(claims) {
    await studentOwner(m, claims);
    await requireSchema(m, 'work_location');
    const result = await m.sequelize.transaction({ isolationLevel: 'REPEATABLE READ', readOnly: true }, async tx => {
      await m.sequelize.query('SET TRANSACTION READ ONLY', { transaction: tx });
      await studentOwner(m, claims, tx);
      return projection(claims, tx);
    });
    await studentOwner(m, claims);
    return result;
  }
  async function save(claims, body) {
    await studentOwner(m, claims);
    await requireSchema(m, 'work_location');
    const values = locationPayload(body);
    return m.sequelize.transaction(async tx => {
      await m.sequelize.query("SET LOCAL lock_timeout='5s'", { transaction: tx });
      await lockOwner(claims, tx);
      const { requestCompany } = await placementContext(claims.id, tx);
      if (values.context_request_id !== (requestCompany?.id || null)) fail(409, 'WORK_LOCATION_PLACEMENT_CHANGED', 'คำร้องหรือรอบเปลี่ยนแล้ว กรุณาเปิดข้อมูลล่าสุดก่อนบันทึก ร่างยังอยู่');
      if (values.request_id) {
        const context = await currentPlacement(m, claims.id, tx, true);
        if (values.request_id !== context.placement?.id) fail(409, 'WORK_LOCATION_PLACEMENT_CHANGED', 'รอบฝึกงานเปลี่ยนหรือไม่ชัดเจน ร่างยังอยู่ กรุณาเปิดข้อมูลรอบล่าสุดก่อนบันทึก');
      }
      const [current] = await select(`SELECT ${fields} FROM public.coop_work_locations WHERE student_id=$student AND coop_request_id IS NOT DISTINCT FROM $request::uuid FOR UPDATE`, {student:claims.id,request:values.request_id}, tx);
      // Identity prevents an old form matching version 1 of a replacement draft.
      if ((current?.id || null) !== values.location_id || (current?.version || 0) !== values.version) fail(409, 'WORK_LOCATION_CONFLICT', 'ข้อมูลเปลี่ยนหรือลบแล้ว ร่างยังอยู่ กรุณาเปิดข้อมูลล่าสุดก่อนบันทึก');
      const components = values.address_components === undefined ? current?.address_components || null : values.address_components;
      // Legacy clients can still submit text. Drop components if that text no longer represents them.
      const storedComponents = values.address_components === undefined && current?.address !== values.address ? null : components;
      const bind = {student:claims.id,request:values.request_id,address:values.address,url:values.google_maps_url,components:storedComponents ? JSON.stringify(storedComponents) : null};
      if (!current) await select(`INSERT INTO public.coop_work_locations(id,student_id,coop_request_id,address,address_components,google_maps_url,version)
        VALUES($id,$student,$request,$address,$components::jsonb,$url,1) RETURNING id`, {...bind,id:randomUUID()}, tx);
      else if (current.address !== values.address || current.google_maps_url !== values.google_maps_url || !isDeepStrictEqual(current.address_components, storedComponents)) await select(`UPDATE public.coop_work_locations
        SET address=$address,address_components=$components::jsonb,google_maps_url=$url,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=$id AND student_id=$student RETURNING id`, {...bind,id:current.id}, tx);
      await studentOwner(m, claims, tx);
      return projection(claims, tx, values.request_id);
    });
  }
  async function link(claims, body) {
    await studentOwner(m, claims); await requireSchema(m, 'work_location');
    object(body, ['request_id','location_id','version']); uuid(body.request_id,'request_id'); uuid(body.location_id,'location_id');
    if (!Number.isInteger(body.version) || body.version < 1 || body.version >= 2147483647) fail(400,'WORK_LOCATION_VERSION_REQUIRED','กรุณาเปิดข้อมูลล่าสุดก่อนเชื่อมรอบ');
    return m.sequelize.transaction(async tx => {
      await m.sequelize.query("SET LOCAL lock_timeout='5s'", {transaction:tx}); await lockOwner(claims,tx);
      const context = await currentPlacement(m,claims.id,tx,true);
      if (context.placement?.id !== body.request_id) fail(409,'WORK_LOCATION_PLACEMENT_CHANGED','รอบหรือบริษัทเปลี่ยนหรือมีหลายรายการ กรุณาตรวจสอบข้อมูลล่าสุด');
      const [source] = await select(`SELECT ${fields} FROM public.coop_work_locations WHERE student_id=$student AND coop_request_id IS NULL FOR UPDATE`,{student:claims.id},tx);
      if (!source || source.id !== body.location_id || source.version !== body.version) fail(409,'WORK_LOCATION_CONFLICT','ข้อมูลเบื้องต้นเปลี่ยนหรือลบแล้ว กรุณาตรวจสอบข้อมูลล่าสุด');
      const [target] = await select('SELECT id FROM public.coop_work_locations WHERE coop_request_id=$request FOR UPDATE',{request:body.request_id},tx);
      if (target) fail(409,'WORK_LOCATION_TARGET_EXISTS','รอบนี้มีสถานที่บันทึกไว้แล้ว ระบบจะไม่เขียนทับ กรุณาเปิดข้อมูลรอบนั้นเพื่อแก้ไข');
      await select('UPDATE public.coop_work_locations SET coop_request_id=$request,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=$id AND student_id=$student RETURNING id',{request:body.request_id,id:source.id,student:claims.id},tx);
      await studentOwner(m,claims,tx); return projection(claims,tx,body.request_id);
    });
  }
  async function remove(claims, body) {
    await studentOwner(m, claims); await requireSchema(m, 'work_location');
    object(body, ['location_id', 'context_request_id', 'version']); uuid(body.location_id, 'location_id');
    if (!Object.hasOwn(body, 'context_request_id')) fail(409, 'WORK_LOCATION_CONTEXT_REQUIRED', 'กรุณาเปิดข้อมูลสถานที่ล่าสุดก่อนลบ');
    if (body.context_request_id != null) uuid(body.context_request_id, 'context_request_id');
    if (!Number.isInteger(body.version) || body.version < 1 || body.version >= 2147483647) fail(400, 'WORK_LOCATION_VERSION_REQUIRED', 'กรุณาเปิดข้อมูลล่าสุดก่อนลบ');
    return m.sequelize.transaction(async tx => {
      await m.sequelize.query("SET LOCAL lock_timeout='5s'", { transaction: tx });
      await lockOwner(claims, tx);
      const { requestCompany } = await placementContext(claims.id, tx);
      if ((body.context_request_id ?? null) !== (requestCompany?.id || null)) fail(409, 'WORK_LOCATION_PLACEMENT_CHANGED', 'คำร้องหรือรอบเปลี่ยนแล้ว กรุณาเปิดข้อมูลล่าสุดก่อนลบ');
      const [current] = await select(`SELECT ${fields} FROM public.coop_work_locations WHERE id=$id AND student_id=$student FOR UPDATE`, { id: body.location_id, student: claims.id }, tx);
      if (!current || current.version !== body.version) fail(409, 'WORK_LOCATION_CONFLICT', 'ข้อมูลเปลี่ยนหรือลบแล้ว กรุณาเปิดข้อมูลล่าสุดก่อนลบ');
      // Never delete linked locations, including cancelled-request audit records.
      if (current.coop_request_id !== null) fail(409, 'WORK_LOCATION_LINKED', 'ลบได้เฉพาะข้อมูลเบื้องต้นที่ยังไม่ผูกคำร้องเท่านั้น');
      const deleted = await select(`DELETE FROM public.coop_work_locations WHERE id=$id AND student_id=$student
        AND coop_request_id IS NULL AND version=$version RETURNING id`, { id: current.id, student: claims.id, version: body.version }, tx);
      if (!deleted.length) fail(409, 'WORK_LOCATION_CONFLICT', 'ข้อมูลเปลี่ยนแล้ว กรุณาเปิดข้อมูลล่าสุดก่อนลบ');
      await studentOwner(m, claims, tx);
      return { deleted: true };
    });
  }
  // Cancelled requests retain already linked locations as history. A preliminary
  // row has no persisted request provenance; cancellation must never claim it.
  return { read, save, link, remove };
}
// Call only after the caller has authorized these exact request IDs. No identity
// or broad student query is performed here. Optional storage never breaks T03/F05.
async function optionalWorkLocations(m, requestIds) {
  const ids = [...new Set(requestIds.filter(Boolean))]; ids.forEach(id => uuid(id));
  try {
    if (!await schemaReady(m, 'work_location')) return { state: 'schema_not_ready', items: [] };
    if (!ids.length) return { state: 'ready', items: [] };
    const rows = await m.sequelize.query('SELECT coop_request_id,address,google_maps_url,version,updated_at FROM public.coop_work_locations WHERE coop_request_id=ANY($ids::uuid[])',
      { bind: { ids }, type: QueryTypes.SELECT });
    return { state: 'ready', items: rows.map(row => ({ ...row, google_maps_url: googleMapsUrl(row.google_maps_url) })) };
  } catch { return { state: 'unavailable', items: [] }; }
}
function workLocationProjection(batch, requestId) {
  if (!requestId) return { state: 'no_placement', location: null };
  const row = batch.items.find(item => item.coop_request_id === requestId);
  return { state: batch.state === 'ready' ? row ? 'saved' : 'empty' : batch.state,
    location: row ? { address: row.address, google_maps_url: row.google_maps_url, updated_at: row.updated_at } : null };
}
module.exports = { createWorkLocationService, optionalWorkLocations, workLocationProjection, locationPayload };
