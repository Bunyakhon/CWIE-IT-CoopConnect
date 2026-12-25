const crypto = require('node:crypto');
const { WorkflowError, uuid, object } = require('../validators/roleWorkflow.validator');

const TYPES = ['cooperation', 'placement'];
const fail = (message, status = 400) => { throw new WorkflowError(message, status); };
function documentInclude(m) {
  return { model: m.CoopDocument, as: 'documents', separate: true,
    attributes: ['id', 'document_type', 'status', 'version', 'document_number', 'generated_at', 'updatedAt'],
    order: [['document_type', 'ASC']] };
}
// Student tracking reads existing metadata only; an absent document is not a draft.
function studentDocumentTracking(request) {
  return { format: 'html', official: false, items: TYPES.map(document_type => {
    const document = (request.documents || []).find(row => row.document_type === document_type);
    const content = document?.status === 'generated' && Boolean(document.generated_at);
    const path = `/api/coop-requests/${encodeURIComponent(request.id)}/documents/${document_type}`;
    const missing = ['approved', 'document_issued', 'in_progress'].includes(request.status) ? 'processing'
      : ['cancelled', 'rejected'].includes(request.status) ? 'not_applicable' : 'awaiting_approval';
    return { document_type, status: document?.status ?? 'missing', stage: document?.status ?? missing,
      id: document?.id ?? null, latest_version: document?.version ?? null, updated_at: document?.updatedAt ?? null,
      generated_at: document?.generated_at ?? null, preview_url: content ? `${path}/preview` : null,
      download_url: content ? `${path}/download` : null };
  }) };
}
// Filters narrow the caller's existing authorized query; they never grant access.
function trackingFilters(m, query) {
  if (query.academic_year !== undefined && (typeof query.academic_year !== 'string' || !/^[0-9]{1,4}$/.test(query.academic_year) || Number(query.academic_year) < 1)) fail('ปีการศึกษาไม่ถูกต้อง');
  if (query.semester !== undefined && (typeof query.semester !== 'string' || !/^[1-9][0-9]*$/.test(query.semester) || !Number.isSafeInteger(Number(query.semester)))) fail('ภาคเรียนไม่ถูกต้อง');
  if (query.period !== undefined && (query.period !== 'legacy' || query.academic_year !== undefined || query.semester !== undefined)) fail('ตัวกรองรอบไม่ถูกต้อง');
  if (query.program !== undefined && (typeof query.program !== 'string' || !query.program.trim() || query.program.length > 80)) fail('สาขาไม่ถูกต้อง');
  if (query.document_type !== undefined && !TYPES.includes(query.document_type)) fail('ประเภทเอกสารไม่ถูกต้อง');
  if (query.document_status !== undefined && !['all', 'missing', 'draft', 'generated', 'cancelled'].includes(query.document_status)) fail('สถานะเอกสารไม่ถูกต้อง');
  const documentType = query.document_type || 'cooperation';
  const predicate = query.document_status && query.document_status !== 'all'
    ? m.sequelize.literal(query.document_status === 'missing'
      ? `NOT EXISTS (SELECT 1 FROM public.coop_documents d WHERE d.coop_request_id="CoopRequest".id AND d.document_type='${documentType}')`
      : `EXISTS (SELECT 1 FROM public.coop_documents d WHERE d.coop_request_id="CoopRequest".id AND d.document_type='${documentType}' AND d.status='${query.document_status}')`)
    : null; // Only allowlisted enums are interpolated; search/year/program use bound ORM values.
  return { predicate, requestWhere: query.period === 'legacy' ? { academic_period_id: null } : {}, studentWhere: query.program ? { major: query.program } : undefined,
    period: { model: m.CoopAcademicPeriod, as: 'academicPeriod', attributes: ['id', 'academic_year', 'semester'],
      ...(query.academic_year || query.semester ? { required: true, where: { ...(query.academic_year && { academic_year: Number(query.academic_year) }), ...(query.semester && { semester: Number(query.semester) }) } } : { required: false }) } };
}
async function documentRevisions(m, documents, transaction) {
  if (!documents.length) return [];
  const { Op } = require('sequelize');
  const rows = await m.CoopDocumentRevision.findAll({ where: { coop_document_id: { [Op.in]: documents.map(d => d.id) } },
    attributes: ['id', 'coop_document_id', 'version', 'action', 'status', 'createdAt'],
    order: [['created_at', 'ASC'], ['id', 'ASC']], transaction });
  return rows.map(row => ({ ...row.toJSON(), document_type: documents.find(d => d.id === row.coop_document_id).document_type }));
}
// Caller MUST authorize the owning request before using this private content reader.
async function readDocumentContent(m, id, type, query = {}, transaction) {
  uuid(id, 'request id');
  if (!TYPES.includes(type)) fail('ประเภทเอกสารไม่ถูกต้อง');
  object(query, ['version'], { empty: true });
  const document = await m.CoopDocument.findOne({ where: { coop_request_id: id, document_type: type }, transaction });
  if (!document) fail('ไม่พบเอกสาร', 404);
  let current = document;
  if (query.version !== undefined) {
    if (typeof query.version !== 'string' || !/^[1-9][0-9]*$/.test(query.version) || !Number.isSafeInteger(Number(query.version))) fail('ฉบับเอกสารไม่ถูกต้อง');
    current = await m.CoopDocumentRevision.findOne({ where: { coop_document_id: document.id, version: Number(query.version) }, transaction });
    if (!current) fail('ไม่พบฉบับเอกสาร', 404);
  }
  if (current.status !== 'generated' || !current.rendered_html) fail('เอกสารยังไม่มีฉบับตัวอย่างที่เปิดอ่านได้', 409);
  if (crypto.createHash('sha256').update(current.rendered_html).digest('hex') !== current.content_sha256) fail('ตรวจสอบเนื้อหาเอกสารไม่สำเร็จ', 500);
  const historical = document.status !== 'generated' || current.version !== document.version;
  return { html: current.rendered_html, filename: `${historical ? 'historical-' : ''}${type}-${document.id}-v${current.version}.html` };
}
module.exports = { documentInclude, documentRevisions, trackingFilters, readDocumentContent, studentDocumentTracking };
