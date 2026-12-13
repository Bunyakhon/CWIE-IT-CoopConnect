const { randomUUID } = require('node:crypto');
const { WorkflowError, object, uuid } = require('../validators/roleWorkflow.validator');
const { authorizeWorkspace } = require('./coopWorkspaceAccess');
const { authorizeActor } = require('./unifiedAuth.service');
const { assertAccountAccess } = require('./adminAccountAccess.service');
const { template, metadata } = require('./studentConsentTemplate');
const storage = require('./studentConsentStorage');
const pdf = require('./studentConsentPdf');
const ADMIN_PERMISSION = 'student-consent-documents.read';
const fail = (message, status = 400, code = 'CONSENT_INVALID') => { throw Object.assign(new WorkflowError(message, status), { code }); };
// Match the exact formats used by Profile's explicit registered-address copy.
// A parent's nonempty saved text must match; never infer a shared residence.
function linkedParentAddress(raw, registered) {
  if (!raw || !registered) return {};
  const part = value => String(value ?? '').trim().replace(/\s+/gu, ' ');
  if (!part(raw)) return {};
  const bangkok = part(registered.province).replace(/^(?:จังหวัด\s*|จ\.\s*)/u, '') === 'กรุงเทพมหานคร';
  const formatted = legacy => [['house_no', ''], ['moo', 'หมู่ '], ['road', 'ถนน'], ['subdistrict', legacy ? 'ตำบล/แขวง' : bangkok ? 'แขวง' : 'ตำบล'],
    ['district', legacy ? 'อำเภอ/เขต' : bangkok ? 'เขต' : 'อำเภอ'], ['province', 'จังหวัด'], ['postal_code', '']]
    .map(([key, prefix]) => { const value = part(registered[key]);
      const prefixed = !legacy && ({ subdistrict: /^(?:ตำบล|แขวง)/u, district: /^(?:อำเภอ|เขต)/u, province: /^จังหวัด/u })[key]?.test(value);
      return value ? (prefixed ? '' : prefix) + value : ''; }).filter(Boolean).join(' ');
  if (![formatted(false), formatted(true)].includes(part(raw))) return {};
  return Object.fromEntries(['house_no', 'moo', 'road', 'subdistrict', 'district', 'province', 'postal_code'].map(key => [key, part(registered[key])]));
}
function dto(row, owner = false) {
  return { id: row.id, document_code: row.document_code, template_version: row.template_version,
    template_sha256: row.template_sha256, revision: row.revision, status: row.status, file_sha256: row.file_sha256,
    source_document_id: row.source_document_id, created_at: row.createdAt, signed_at: row.signed_at,
    signature_status: row.status === 'signed' ? 'recorded_identity_unverified' : 'not_signed',
    ...(owner ? { fields: row.fields, font_sizes: row.font_sizes } : {}),
    ...(row.signer_evidence ? { signer_evidence: row.signer_evidence } : {}) };
}
function historyHideReason(row, latest, signedSources) {
  if (row.status !== 'filled') return 'เอกสารที่ลงลายเซ็นแล้วต้องเก็บเป็นหลักฐาน';
  if (row.id === latest?.id) return 'ฉบับล่าสุดยังเป็นเอกสารปัจจุบัน';
  if (signedSources.has(row.id)) return 'ฉบับนี้เป็นต้นทางของเอกสารที่ลงลายเซ็นแล้ว';
  return null;
}
function createStudentConsentService(m) {
  async function access(context, id, tx, write = false) {
    uuid(id); const { role, claims } = context;
    const student = await m.Student.findByPk(id, { attributes: ['id', 'student_id', 'first_name', 'last_name', 'advisor_teacher_id', 'major', 'track', 'status'],
      transaction: tx, ...(write ? { lock: tx.LOCK.UPDATE } : {}) });
    if (!student || student.track !== 'co_op') fail('ไม่พบเอกสารในขอบเขตสิทธิ์', 404);
    if (role === 'student') {
      if (claims.actor_type !== 'student' || claims.role !== 'student' || claims.id !== id) fail('ไม่มีสิทธิ์ในเอกสารนี้', 403);
      authorizeActor(student, 'student'); await assertAccountAccess(m, 'student', id, { transaction: tx, issuedAt: claims.iat });
    } else {
      if (write) fail('บทบาทนี้อ่านเอกสารได้อย่างเดียว', 403);
      await authorizeWorkspace(m, context, role === 'super_admin' ? ADMIN_PERMISSION : 'coop-search.read', tx);
      if (role === 'teacher' && student.advisor_teacher_id !== claims.id) fail('เฉพาะอาจารย์ที่ปรึกษาประจำชั้นของนักศึกษา', 403);
    }
    return student;
  }
  async function ready(tx) {
    const [[r]] = await m.sequelize.query("SELECT to_regclass('public.student_consent_documents') IS NOT NULL AS ready", { transaction: tx }); return r.ready;
  }
  async function requireReady(tx) { if (!await ready(tx)) fail('เอกสารยังรอเปิดใช้โครงสร้างข้อมูลโดยผู้ดูแล ดูต้นฉบับได้ตามปกติ', 503, 'CONSENT_SCHEMA_REQUIRED'); }
  async function list(context, id) {
    const result = await m.sequelize.transaction({ isolationLevel: 'REPEATABLE READ', readOnly: true }, async tx => {
      await access(context, id, tx); const schemaReady = await ready(tx);
      const rows = schemaReady ? await m.StudentConsentDocument.findAll({ where: { student_id: id, document_code: template.code }, order: [['revision', 'DESC']], transaction: tx }) : [];
      const owner = context.role === 'student', signedSources = new Set(rows.filter(row => row.status === 'signed').map(row => row.source_document_id));
      const documents = await Promise.all(rows.map(async row => {
        if (!owner) return dto(row);
        const reason = historyHideReason(row, rows[0], signedSources);
        if (!reason && await storage.hiddenReceipt(row)) return null;
        return { ...dto(row, true), can_hide: !reason, hide_disabled_reason: reason };
      }));
      await access(context, id, tx);
      return { template: metadata(), schema_ready: schemaReady, documents: documents.filter(Boolean),
        latest: rows.length ? dto(rows[0], context.role === 'student') : null };
    });
    await access(context, id); return result;
  }
  async function hide(context, studentId, documentId, input) {
    if (context.role !== 'student') fail('เฉพาะเจ้าของเอกสารเท่านั้น', 403);
    uuid(documentId); object(input, ['expected_revision']);
    if (!Number.isSafeInteger(input.expected_revision) || input.expected_revision < 1) fail('ฉบับเอกสารไม่ถูกต้อง');
    return m.sequelize.transaction(async transaction => {
      await access(context, studentId, transaction, true); await requireReady(transaction);
      // Same owner lock as Save/Sign; all lifecycle rows remain authoritative.
      const rows = await m.StudentConsentDocument.findAll({ where: { student_id: studentId, document_code: template.code }, order: [['revision', 'DESC']], transaction });
      const row = rows.find(item => item.id === documentId); if (!row) fail('ไม่พบเอกสารในขอบเขตสิทธิ์', 404);
      const signedSources = new Set(rows.filter(item => item.status === 'signed').map(item => item.source_document_id));
      const reason = historyHideReason(row, rows[0], signedSources); if (reason) fail(reason, 409, 'CONSENT_HIDE_PROTECTED');
      if (await storage.hiddenReceipt(row)) return { hidden: true, replayed: true };
      if (rows[0].revision !== input.expected_revision) fail('เอกสารเปลี่ยนแล้ว กรุณาตรวจฉบับล่าสุด', 409, 'CONSENT_STALE');
      await storage.read(row);
      const [[time]] = await m.sequelize.query('SELECT clock_timestamp() AS now', { transaction });
      await access(context, studentId, transaction);
      // The durable receipt commits visibility only; retain it on uncertain DB
      // transaction completion. No row/file deletion or evidence rewrite occurs.
      await storage.hideRevision(row, rows[0].revision, new Date(time.now).toISOString());
      return { hidden: true, replayed: false };
    });
  }
  async function autoFill(context, id) {
    const result = await m.sequelize.transaction({ isolationLevel: 'REPEATABLE READ', readOnly: true }, async tx => {
      if (context.role !== 'student') fail('เฉพาะเจ้าของเอกสาร', 403);
      const student = await access(context, id, tx);
      const profile = await m.StudentProfile.findOne({ where: { student_id: id }, attributes: ['prefix', 'father_name', 'father_phone', 'father_address', 'mother_name', 'mother_phone', 'mother_address',
        'emergency_contact_name', 'emergency_contact_relation', 'emergency_contact_address', 'emergency_contact_phone'], transaction: tx });
      const registered = await m.StudentAddress.findOne({ where: { student_id: id, address_type: 'registered' },
        attributes: ['house_no', 'moo', 'road', 'subdistrict', 'district', 'province', 'postal_code'], transaction: tx });
      const choice = (relationship, name, phone, address, description = '') => ({ relationship, name: name || '',
        fields: { guardian_name: name || '', phone: phone || '', ...linkedParentAddress(address, registered), relationship_other: description }, address_reference: address || '' });
      // An emergency contact is not implicitly a guardian. Use only an explicit declaration.
      const otherGuardian = profile?.emergency_contact_relation?.trim() === 'ผู้ปกครอง';
      return { fields: { student_name: [profile?.prefix, student.first_name, student.last_name].filter(Boolean).join(' '), student_number: student.student_id },
        guardian_choices: [choice('father', profile?.father_name, profile?.father_phone, profile?.father_address),
          choice('mother', profile?.mother_name, profile?.mother_phone, profile?.mother_address),
          choice('other', otherGuardian ? profile.emergency_contact_name : '', otherGuardian ? profile.emergency_contact_phone : '', otherGuardian ? profile.emergency_contact_address : '', otherGuardian ? 'ผู้ปกครอง' : '')] };
    });
    await access(context, id); return result;
  }
  async function file(context, studentId, id) {
    const result = await m.sequelize.transaction({ isolationLevel: 'REPEATABLE READ', readOnly: true }, async tx => {
      await access(context, studentId, tx); await requireReady(tx); uuid(id);
      const row = await m.StudentConsentDocument.findOne({ where: { id, student_id: studentId, document_code: template.code }, transaction: tx });
      if (!row) fail('ไม่พบเอกสาร', 404);
      const bytes = await storage.read(row); await access(context, studentId, tx); return { bytes, document: dto(row) };
    });
    await access(context, studentId); return result;
  }
  async function source(context, id) { await access(context, id); return pdf.original(); }
  async function searchStaff(context, query) {
    object(query, ['search', 'page'], { empty: true });
    if (typeof query.search !== 'string' || query.search.trim().length < 2 || query.search.length > 100) fail('กรุณาค้นหารหัสหรือชื่อนักศึกษาอย่างน้อย 2 ตัวอักษร');
    const page = Number(query.page || 1); if (!Number.isSafeInteger(page) || page < 1 || page > 100000) fail('เลขหน้าไม่ถูกต้อง');
    const { Op } = require('sequelize');
    // Existing Staff request workspace has system-wide co_op student scope.
    // This search also finds an owner who saved consent before submitting S05.
    await authorizeWorkspace(m, context, 'coop-search.read');
    const pattern = `%${query.search.trim().replace(/[\\%_]/g, '\\$&')}%`;
    const result = await m.Student.findAndCountAll({ where: { track: 'co_op', [Op.or]: ['student_id', 'first_name', 'last_name'].map(key => ({ [key]: { [Op.iLike]: pattern } })) },
      attributes: ['id', 'student_id', 'first_name', 'last_name', 'major'], limit: 20, offset: (page - 1) * 20, order: [['student_id', 'ASC'], ['id', 'ASC']] });
    await authorizeWorkspace(m, context, 'coop-search.read'); return { students: result.rows, total: result.count, page, page_size: 20 };
  }
  async function save(context, studentId, input, signingId = null) {
    if (context.role !== 'student') fail('บทบาทนี้ไม่มีสิทธิ์แก้ไขหรือลงนาม', 403);
    object(input, signingId ? ['operation_id', 'expected_revision', 'file_sha256', 'signature_png', 'signer_name', 'confirmed_intent', 'reviewed_document', 'declaration_version'] : ['operation_id', 'expected_revision', 'template_version', 'template_sha256', 'fields', 'font_sizes']);
    uuid(input.operation_id);
    if (!Number.isSafeInteger(input.expected_revision) || input.expected_revision < 0 || input.expected_revision > 2147483645) fail('Revision ไม่ถูกต้อง');
    const command = storage.hash(JSON.stringify([signingId, input])); let newFileId, transaction;
    try {
      transaction = await m.sequelize.transaction(); const student = await access(context, studentId, transaction, true); await requireReady(transaction);
      const replay = await m.StudentConsentDocument.findOne({ where: { student_id: studentId, operation_id: input.operation_id }, transaction });
      if (replay) { if (replay.command_sha256 !== command) fail('Operation นี้ใช้กับข้อมูลอื่นแล้ว', 409); await storage.read(replay); await transaction.commit(); return { document: dto(replay, true), replayed: true }; }
      const latest = await m.StudentConsentDocument.findOne({ where: { student_id: studentId, document_code: template.code }, order: [['revision', 'DESC']], transaction });
      if ((latest?.revision || 0) !== input.expected_revision) fail('เอกสารเปลี่ยนแล้ว กรุณาเปิดฉบับล่าสุด ข้อมูลที่กรอกยังอยู่', 409, 'CONSENT_STALE');
      let bytes, fields, fontSizes, signedAt = null, signerEvidence = null;
      if (signingId) {
        uuid(signingId);
        if (!latest || latest.id !== signingId || latest.status !== 'filled' || latest.file_sha256 !== input.file_sha256) fail('ต้องเปิด Filled PDF ฉบับล่าสุดก่อนลงนาม', 409);
        if (latest.template_version !== template.version || latest.template_sha256 !== template.sha256) fail('Template เดิมไม่พร้อมลงนาม กรุณาติดต่อผู้ดูแล', 409);
        if (input.confirmed_intent !== true || input.reviewed_document !== true || input.declaration_version !== 'guardian-intent-v1') fail('ผู้ปกครองต้องอ่านเอกสารและยืนยันเจตนาลงนามด้วยตนเอง');
        const png = pdf.signaturePng(input.signature_png), filled = await storage.read(latest);
        const [[time]] = await m.sequelize.query('SELECT clock_timestamp() AS now', { transaction }); signedAt = new Date(time.now);
        bytes = await pdf.sign(filled, png, input.signer_name, signedAt); fields = latest.fields; fontSizes = latest.font_sizes;
        signerEvidence = { identity_status: 'unverified', declared_role: 'guardian', signer_name: input.signer_name.trim(), declaration_version: 'guardian-intent-v1',
          confirmed_intent: true, reviewed_document: true, source_file_sha256: latest.file_sha256, signature_sha256: storage.hash(png), recorded_at: signedAt.toISOString(),
          submitted_by: { actor_type: 'student', id: studentId }, note: 'บันทึกภาพลายเซ็นและคำยืนยันผ่านบัญชีนักศึกษา ยังไม่ได้ยืนยันตัวตนผู้ปกครอง' };
      } else {
        if (input.template_version !== template.version || input.template_sha256 !== template.sha256) fail('Template เปลี่ยน กรุณาเปิดฉบับที่รองรับ', 409);
        if (latest && (latest.template_version !== template.version || latest.template_sha256 !== template.sha256)) fail('Template เดิมไม่พร้อมแก้ไข ไม่เปลี่ยน Template ให้อัตโนมัติ', 409);
        const profile = await m.StudentProfile.findOne({ where: { student_id: studentId }, attributes: ['prefix'], transaction });
        const identity = { student_name: [profile?.prefix, student.first_name, student.last_name].filter(Boolean).join(' '), student_number: student.student_id };
        ({ fields, font_sizes: fontSizes } = pdf.validate(input.fields, input.font_sizes || {}, identity)); bytes = await pdf.fill(fields, fontSizes);
      }
      if (bytes.length > 8 * 1024 * 1024) fail('เอกสารมีขนาดเกินที่รองรับ');
      newFileId = randomUUID(); const storagePath = await storage.write(studentId, newFileId, bytes);
      const row = await m.StudentConsentDocument.create({ id: newFileId, student_id: studentId, document_code: template.code, template_version: template.version,
        template_sha256: template.sha256, fields, font_sizes: fontSizes, status: signingId ? 'signed' : 'filled', storage_path: storagePath,
        file_sha256: storage.hash(bytes), file_size: bytes.length, revision: (latest?.revision || 0) + 1, source_document_id: latest?.id || null,
        signed_at: signedAt, signer_evidence: signerEvidence, actor_student_id: studentId, operation_id: input.operation_id, command_sha256: command }, { transaction });
      await access(context, studentId, transaction); await transaction.commit(); return { document: dto(row, true), replayed: false };
    } catch (e) {
      // A failed/uncertain COMMIT must retain bytes for reconciliation/replay.
      let rolledBack = false;
      if (transaction && !transaction.finished) { try { await transaction.rollback(); rolledBack = true; } catch { /* Retain bytes. */ } }
      if (rolledBack && newFileId) await storage.discardUncommitted(studentId, newFileId).catch(() => {});
      throw e;
    }
  }
  return { access, list, autoFill, file, source, save, searchStaff, hide };
}
module.exports = { createStudentConsentService, ADMIN_PERMISSION };
