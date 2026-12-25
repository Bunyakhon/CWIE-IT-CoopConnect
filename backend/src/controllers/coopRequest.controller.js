const {
  CoopRequest,
  CoopRequestDeliveryMethod,
  CoopRequestPrerequisiteCourse,
  CoopRequestReview,
  Student,
  StudentProfile,
  Teacher,
  Company,
  JobPosting,
  sequelize,
} = require("../models");
const {normalizePrerequisites, prerequisiteInclude} = require('../services/coopPrerequisites');
const { evaluateEligibility } = require('../services/coopAcademic.rules');
const eligibility = require('../services/coopEligibility.service').createEligibilityService(require('../models'));
const academic = require('../services/coopAcademic.service').createAcademicService(require('../models'));
const PREREQUISITE_INCLUDE = prerequisiteInclude(require('../models'));
const REVIEW_INCLUDE = {model: CoopRequestReview, as: 'reviews', attributes: ['actor_role','student_id','teacher_id','department_staff_id','decision','from_status','to_status','reason','created_at'],
  include: [{model: Teacher, as: 'teacher', attributes: ['id', 'academic_title', 'first_name', 'last_name', 'position'], required: false}],
  separate: true, order: [['created_at','ASC'],['id','ASC']]};
const { Op } = require("sequelize");
const { publishedJobWhere, isPublishedJobAvailable } = require("../services/jobEligibility");
const { companyVisibilityWhere, decorateCompany, companyRequestAddress } = require("../services/internthDevelopmentData");
const { requireClassAdvisor } = require('../services/coopClassAdvisor.service');
const { readDepartmentHead } = require('../services/coopDepartmentHead.service');
const { authorizeActor } = require('../services/unifiedAuth.service');
const documentRead = require('../services/coopDocumentRead.service');
const registry = require('../models');

const ACTIVE_STATUSES = new Set([
  "submitted",
  "staff_review",
  "advisor_review",
  "department_head_review",
  "approved",
  "document_issued",
  "in_progress",
]);

const CANCELLABLE_STATUSES = new Set([
  "submitted",
  "staff_review",
  "advisor_review",
  "department_head_review",
]);

const DELIVERY_METHODS = new Set(["self_submit", "postal", "email"]);

const INPUT_FIELDS = new Set([
  "company_name",
  "company_province",
  "letter_recipient_name",
  "letter_recipient_position_department",
  "company_address",
  "work_start_date",
  "work_end_date",
  "delivery_methods",
  "company_id",
  "job_posting_id",
  "prerequisite_courses",
  "prerequisite_catalog_revision",
  "academic_period_id",
]);

const DELIVERY_METHOD_INCLUDE = {
  model: CoopRequestDeliveryMethod,
  as: "deliveryMethods",
  attributes: ["id", "method"],
};

const STUDENT_INCLUDE = {
  model: Student,
  as: "student",
  attributes: [
    "first_name",
    "last_name",
    "student_id",
    "year_level",
    "gpa",
    "email",
    "advisor_teacher_id",
  ],
  include: [
    {
      model: StudentProfile,
      as: "profile",
      attributes: ["prefix", "current_phone"],
      required: false,
    },
    {
      model: Teacher,
      as: "advisorTeacher",
      attributes: ["id", "academic_title", "first_name", "last_name"],
      required: false,
    },
  ],
};

function validationError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function normalizeRequiredText(value, field, maxLength) {
  if (typeof value !== "string") {
    throw validationError(`${field} ต้องเป็นข้อความ`);
  }

  const normalized = value.trim();
  if (!normalized) {
    throw validationError(`กรุณากรอก${field}`);
  }
  if (Number.isFinite(maxLength) && normalized.length > maxLength) {
    throw validationError(`${field} ต้องมีความยาวไม่เกิน ${maxLength} ตัวอักษร`);
  }

  return normalized;
}

function normalizeOptionalText(value, field, maxLength) {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  if (typeof value !== "string") {
    throw validationError(`${field} ต้องเป็นข้อความ`);
  }

  const normalized = value.trim();
  if (normalized.length > maxLength) {
    throw validationError(`${field} ต้องมีความยาวไม่เกิน ${maxLength} ตัวอักษร`);
  }

  return normalized || null;
}

function normalizeOptionalUuid(value, field) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw Object.assign(validationError(`${field} must be a valid identifier`), { code: "COOP_REFERENCE_INVALID" });
  }
  return value;
}

function normalizeDate(value, field) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw validationError(`${field} ต้องอยู่ในรูปแบบ YYYY-MM-DD`);
  }

  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw validationError(`${field} ไม่ใช่วันที่ที่ถูกต้อง`);
  }

  return value;
}

function normalizeDeliveryMethods(value) {
  if (!Array.isArray(value)) {
    throw validationError("delivery_methods ต้องเป็นรายการวิธีจัดส่ง");
  }
  if (value.length < 1 || value.length > 3) {
    throw validationError("กรุณาเลือกวิธีจัดส่งหนังสืออย่างน้อย 1 และไม่เกิน 3 วิธี");
  }
  if (new Set(value).size !== value.length) {
    throw validationError("วิธีจัดส่งหนังสือห้ามซ้ำกัน");
  }
  if (value.some((method) => typeof method !== "string" || !DELIVERY_METHODS.has(method))) {
    throw validationError("พบวิธีจัดส่งหนังสือที่ไม่รองรับ");
  }

  return value;
}

function normalizeRequestPayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw validationError("ข้อมูลที่ส่งมาต้องเป็น JSON object");
  }

  const unsupportedFields = Object.keys(body).filter((field) => !INPUT_FIELDS.has(field));
  if (unsupportedFields.length) {
    throw validationError(`ไม่อนุญาตให้ส่งข้อมูล: ${unsupportedFields.join(", ")}`);
  }

  const workStartDate = normalizeDate(body.work_start_date, "วันเริ่มปฏิบัติงาน");
  const workEndDate = normalizeDate(body.work_end_date, "วันสิ้นสุดปฏิบัติงาน");
  if (workEndDate < workStartDate) {
    throw validationError("วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่มปฏิบัติงาน");
  }

  return {
    company_id: normalizeOptionalUuid(body.company_id, "company_id"),
    job_posting_id: normalizeOptionalUuid(body.job_posting_id, "job_posting_id"),
    company_name: normalizeRequiredText(body.company_name, "ชื่อบริษัท / หน่วยงาน", 255),
    company_province: normalizeRequiredText(body.company_province, "จังหวัด", 100),
    letter_recipient_name: normalizeRequiredText(body.letter_recipient_name, "เรียนถึง", 255),
    letter_recipient_position_department: normalizeOptionalText(
      body.letter_recipient_position_department,
      "ตำแหน่ง / หน่วยงานผู้รับหนังสือ",
      255,
    ),
    company_address: normalizeRequiredText(body.company_address, "ที่อยู่"),
    work_start_date: workStartDate,
    work_end_date: workEndDate,
    delivery_methods: normalizeDeliveryMethods(body.delivery_methods),
  };
}

function toErrorResponse(error, res, fallbackMessage) {
  if (error.code === 'JOB_CAPACITY_CONFLICT') return res.status(409).json({ success: false, code: error.code, message: error.message, capacity: error.capacity });
  if (['55P03', '40P01', '40001'].includes(error.original?.code || error.parent?.code)) return res.status(409).json({ success: false, message: 'มีการบันทึกพร้อมกัน กรุณาโหลดข้อมูลล่าสุดแล้วลองใหม่' });
  if (error.code === 'C04_ELIGIBILITY_REQUIRED') return res.status(409).json({ success: false, code: error.code, message: error.message, eligibility: error.eligibility });
  if (error.status === 503 && error.code === 'C04_SCHEMA_REQUIRED') return res.status(503).json({ success: false, code: error.code, message: error.message });
  if ([404, 409].includes(error.status) && !error.code) return res.status(error.status).json({ success: false, message: error.message });
  if (error.status === 400 && error.code?.startsWith('CLASS_ADVISOR_')) return res.status(400).json({ success: false, code: error.code, message: error.message });
  if (error.status === 403 && error.code === 'ACCOUNT_UNAUTHORIZED') return res.status(403).json({ success: false, code: error.code, message: error.message });
    if (error.status === 409 && (error.code?.startsWith('COOP_PREREQUISITE_') || error.code?.startsWith('COOP_ACADEMIC_') || error.code === 'COOP_DEPARTMENT_HEAD_NOT_READY')) return res.status(409).json({ success: false, code: error.code, message: error.message });
  if (error.status === 400) {
    return res.status(400).json({ success: false, message: error.message, ...(error.code === "COOP_REFERENCE_INVALID" ? { code: error.code } : {}) });
  }
  if (error.name === "SequelizeValidationError") {
    return res.status(400).json({
      success: false,
      message: error.errors?.[0]?.message || "ข้อมูลคำร้องไม่ถูกต้อง",
    });
  }
  if (error.name === "SequelizeUniqueConstraintError") {
    return res.status(409).json({
      success: false,
      message: "ข้อมูลวิธีจัดส่งซ้ำกัน",
    });
  }

  console.error("COOP REQUEST ERROR:", error);
  return res.status(500).json({ success: false, message: fallbackMessage });
}

async function findOwnedRequest(id, studentId, options = {}) {
  return CoopRequest.findOne({
    where: { id, student_id: studentId },
    ...options,
  });
}

exports.getMyCoopRequests = async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const data = await sequelize.transaction({ isolationLevel: 'REPEATABLE READ', readOnly: true }, async transaction => {
      const requests = await CoopRequest.findAll({
        where: { student_id: req.user.id },
        include: [DELIVERY_METHOD_INCLUDE, PREREQUISITE_INCLUDE, documentRead.documentInclude(registry)],
        order: [["submitted_at", "DESC"], ["created_at", "DESC"]], transaction,
      });
      const rows = await academic.attach(requests, { transaction });
      return rows.map(row => ({ ...row, document_tracking: documentRead.studentDocumentTracking(row) }));
    });

    return res.status(200).json({
      success: true,
      message: "ดึงรายการคำร้องสหกิจศึกษาสำเร็จ",
      data,
    });
  } catch (error) {
    return toErrorResponse(error, res, "เกิดข้อผิดพลาดในการดึงรายการคำร้องสหกิจศึกษา");
  }
};

exports.getCoopRequestById = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const data = await sequelize.transaction({ isolationLevel: 'REPEATABLE READ', readOnly: true }, async transaction => {
      const request = await findOwnedRequest(req.params.id, req.user.id, {
        include: [DELIVERY_METHOD_INCLUDE, STUDENT_INCLUDE, PREREQUISITE_INCLUDE, REVIEW_INCLUDE, { model: registry.CoopAcademicPeriod, as: 'academicPeriod' }, documentRead.documentInclude(registry)], transaction,
      });
      if (!request) throw Object.assign(new Error('ไม่พบคำร้องสหกิจศึกษา'), { status: 404 });
      const row = (await academic.attach([request], { history: true, transaction }))[0];
      row.department_head = await readDepartmentHead(registry, request.student, { transaction });
      row.document_revisions = await documentRead.documentRevisions(registry, request.documents || [], transaction);
      row.document_tracking = documentRead.studentDocumentTracking(row);
      return row;
    });
    return res.status(200).json({
      success: true,
      message: "ดึงรายละเอียดคำร้องสหกิจศึกษาสำเร็จ",
      data,
    });
  } catch (error) {
    return toErrorResponse(error, res, "เกิดข้อผิดพลาดในการดึงรายละเอียดคำร้องสหกิจศึกษา");
  }
};

exports.getMyDocumentContent = async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { uuid } = require('../validators/roleWorkflow.validator');
    uuid(req.params.id);
    const result = await sequelize.transaction({ isolationLevel: 'REPEATABLE READ', readOnly: true }, async transaction => {
      const request = await findOwnedRequest(req.params.id, req.user.id, { attributes: ['id'], transaction });
      if (!request) throw Object.assign(new Error('ไม่พบคำร้อง'), { status: 404 });
      return documentRead.readDocumentContent(registry, request.id, req.params.type, req.query, transaction);
    });
    res.set({ 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `${req.params.mode === 'download' ? 'attachment' : 'inline'}; filename="${result.filename}"`,
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox" });
    return res.send(result.html);
  } catch (error) { return toErrorResponse(error, res, 'เปิดเอกสารไม่สำเร็จ'); }
};

exports.createCoopRequest = async (req, res) => {
  let transaction;

  try {
    const payload = normalizeRequestPayload(req.body);
    transaction = await sequelize.transaction({ isolationLevel: 'READ COMMITTED' });

    await sequelize.query("SET LOCAL lock_timeout='5s'", { transaction });

    let company = null;
    if (payload.company_id) {
      company = await Company.findOne({ where: { [Op.and]: [{ id: payload.company_id }, companyVisibilityWhere(sequelize)] }, transaction, lock: transaction.LOCK.SHARE });
      if (!company) { await transaction.rollback(); transaction = null; return res.status(404).json({ success: false, code: "COMPANY_UNAVAILABLE", message: "Company is unavailable" }); }
      payload.company_name = company.name;
      payload.company_province = company.province;
      payload.company_address = companyRequestAddress(company);
    }
    let jobPosting;
    if (payload.job_posting_id) {
      // Preserve Company -> Job -> Student -> Request ordering even for API callers
      // that supply a posting without company_id.
      if (!company) {
        const candidate = await JobPosting.findByPk(payload.job_posting_id, { attributes: ['company_id'], transaction });
        if (candidate) company = await Company.findOne({ where: { [Op.and]: [{ id: candidate.company_id }, companyVisibilityWhere(sequelize)] }, transaction, lock: transaction.LOCK.SHARE });
      }
      jobPosting = await JobPosting.findByPk(payload.job_posting_id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!isPublishedJobAvailable(jobPosting)) { await transaction.rollback(); transaction = null; return res.status(400).json({ success: false, code: "JOB_POSTING_UNAVAILABLE", message: "Job posting is unavailable" }); }
      if (company && jobPosting.company_id !== company.id) { await transaction.rollback(); transaction = null; return res.status(400).json({ success: false, code: "JOB_COMPANY_MISMATCH", message: "Job posting does not belong to the selected company" }); }
      if (company) { payload.company_id = company.id; payload.company_name = company.name; payload.company_province = company.province; payload.company_address = companyRequestAddress(company); }
      if (!company) {
        company = await Company.findOne({ where: { [Op.and]: [{ id: jobPosting.company_id }, companyVisibilityWhere(sequelize)] }, transaction, lock: transaction.LOCK.SHARE });
        if (!company) { await transaction.rollback(); transaction = null; return res.status(404).json({ success: false, code: "COMPANY_UNAVAILABLE", message: "Company is unavailable" }); }
        payload.company_id = company.id;
        payload.company_name = company.name;
        payload.company_province = company.province;
        payload.company_address = companyRequestAddress(company);
      }
    }

    // Locking the student row serializes submissions from the same owner so that
    // two simultaneous requests cannot both pass the active-request check.
    const student = await Student.findByPk(req.user.id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!student) {
      await transaction.rollback();
      transaction = null;
      return res.status(404).json({ success: false, message: "ไม่พบข้อมูลนักศึกษา" });
    }
    // Middleware authenticates first; recheck the saved Student after the lock,
    // including changes committed while this submission was waiting.
    authorizeActor(student, 'student');
    await requireClassAdvisor(require('../models'), student, transaction);
    await require('../services/coopDepartmentHead.service').requireDepartmentHead(require('../models'), student, transaction);
    const criteria = await eligibility.submission(student, req.body, transaction);
    const prerequisiteRows = criteria.courses;
    if (prerequisiteRows.some(row => row.status === 'failed') && !await academic.ready(transaction)) {
      throw Object.assign(new Error('ยังไม่เปิดใช้การบันทึกสถานะไม่ผ่าน กรุณาติดต่อเจ้าหน้าที่'), { status: 409, code: 'COOP_ACADEMIC_SCHEMA_REQUIRED' });
    }

    const activeRequest = await CoopRequest.findOne({
      where: {
        student_id: req.user.id,
        status: [...ACTIVE_STATUSES],
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (activeRequest) {
      await transaction.rollback();
      transaction = null;
      return res.status(409).json({
        success: false,
        message: "คุณมีคำร้องสหกิจศึกษาที่ยังดำเนินการอยู่แล้ว",
      });
    }

    // Expiration can pass while waiting for the owner's submission lock.
    if (jobPosting && !isPublishedJobAvailable(jobPosting)) { await transaction.rollback(); transaction = null; return res.status(400).json({ success: false, code: "JOB_POSTING_UNAVAILABLE", message: "Job posting is unavailable" }); }
    if (jobPosting) await require('../services/jobCapacity.service').checkCapacity(require('../models'), jobPosting, transaction);
    const request = await CoopRequest.create(
      {
        ...payload,
        academic_period_id: criteria.periodId,
        eligibility_criteria_snapshot: criteria.snapshot,
        eligibility_criteria_set_id: criteria.snapshot?.id ?? null,
        student_id: req.user.id,
        status: "advisor_review",
        submitted_at: new Date(),
      },
      { transaction },
    );

    await CoopRequestPrerequisiteCourse.bulkCreate(prerequisiteRows.map(row => ({...row, coop_request_id: request.id})), {transaction, validate: true});
    await CoopRequestReview.create({coop_request_id: request.id, actor_role: 'student', student_id: req.user.id,
      teacher_id: null, department_staff_id: null, from_status: 'new', to_status: 'advisor_review', decision: 'submit', reason: null}, {transaction});

    await CoopRequestDeliveryMethod.bulkCreate(
      payload.delivery_methods.map((method) => ({
        coop_request_id: request.id,
        method,
      })),
      { transaction },
    );

    const createdRequest = await findOwnedRequest(request.id, req.user.id, {
      transaction,
      include: [DELIVERY_METHOD_INCLUDE, PREREQUISITE_INCLUDE],
    });
    const [responseData] = await academic.attach([createdRequest], { transaction });
    await transaction.commit();
    transaction = null;
    return res.status(201).json({
      success: true,
      message: "ยื่นคำร้องสหกิจศึกษาเรียบร้อยแล้ว",
      data: responseData,
    });
  } catch (error) {
    if (transaction && !transaction.finished) {
      await transaction.rollback();
    }
    return toErrorResponse(error, res, "เกิดข้อผิดพลาดในการยื่นคำร้องสหกิจศึกษา");
  }
};

exports.getDepartmentHead = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const student = await Student.findByPk(req.user.id, { attributes: ['id', 'advisor_teacher_id'] });
    if (!student) return res.status(404).json({ success: false, message: 'ไม่พบข้อมูลนักศึกษา' });
    return res.json({ success: true, data: await readDepartmentHead(require('../models'), student) });
  } catch (error) {
    return toErrorResponse(error, res, 'ไม่สามารถโหลดข้อมูลหัวหน้าภาควิชาได้ กรุณาลองอีกครั้ง');
  }
};

exports.getClassAdvisorReadiness = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const data = await sequelize.transaction(async transaction => {
      const student = await Student.findByPk(req.user.id, { transaction, lock: transaction.LOCK.SHARE });
      if (!student) throw Object.assign(new Error('ไม่พบข้อมูลนักศึกษา'), { status: 404 });
      authorizeActor(student, 'student');
      try {
        return { ready: true, advisor: await requireClassAdvisor(require('../models'), student, transaction), code: null, message: 'ข้อมูลอาจารย์ที่ปรึกษาประจำชั้นพร้อมสำหรับยื่นคำร้อง' };
      } catch (error) {
        if (!error.code?.startsWith('CLASS_ADVISOR_')) throw error;
        return { ready: false, advisor: error.advisor, code: error.code, message: error.message };
      }
    });
    return res.json({ success: true, data });
  } catch (error) {
    if (error.status === 404) return res.status(404).json({ success: false, message: error.message });
    return toErrorResponse(error, res, 'ไม่สามารถตรวจสอบอาจารย์ที่ปรึกษาประจำชั้นได้ กรุณาลองอีกครั้ง');
  }
};

exports.getPrerequisiteCatalog = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const student = await Student.findByPk(req.user.id, { attributes: ['id', 'major', 'gpa'] });
    if (!student) return res.status(404).json({ success: false, message: 'ไม่พบข้อมูลนักศึกษา' });
    require('../validators/roleWorkflow.validator').object(req.query, ['academic_period_id','academic_year'], { empty:true });
    return res.json({ success: true, data: await eligibility.catalog(student, req.query.academic_period_id, undefined, req.query.academic_year) });
  } catch (error) { return toErrorResponse(error, res, 'ไม่สามารถโหลดรายวิชาที่ต้องผ่านเกณฑ์ได้'); }
};

exports.previewEligibility = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    require('../validators/roleWorkflow.validator').object(req.body, ['academic_period_id', 'academic_year', 'prerequisite_catalog_revision', 'prerequisite_courses']);
    const data = await sequelize.transaction(async transaction => {
      const student = await Student.findByPk(req.user.id, { transaction, lock: transaction.LOCK.SHARE });
      if (!student) throw Object.assign(new Error('ไม่พบข้อมูลนักศึกษา'), { status: 404 });
      authorizeActor(student, 'student');
      const catalog = await eligibility.catalog(student, req.body.academic_period_id, transaction, req.body.academic_year);
      if (catalog.revision !== req.body.prerequisite_catalog_revision) throw Object.assign(new Error('เกณฑ์เปลี่ยนแล้ว กรุณาโหลดรายวิชาใหม่'), { status: 409, code: 'COOP_PREREQUISITE_CATALOG_CHANGED' });
      const { object } = require('../validators/roleWorkflow.validator');
      const input = req.body.prerequisite_courses;
      if (!Array.isArray(input) || input.length !== catalog.courses.length || new Set(input.map(c => c?.course_code)).size !== input.length) throw validationError('รายการวิชาไม่ตรงกับชุดเกณฑ์');
      const rows = input.map(c => {
        object(c, ['course_code', 'status', 'grade']);
        if (!catalog.courses.some(required => required.course_code === c.course_code) || !['passed', 'failed', 'studying', 'unselected'].includes(c.status)
          || c.grade != null && (typeof c.grade !== 'string' || c.grade.length > 10)) throw validationError('ข้อมูลผลการเรียนไม่ถูกต้อง');
        return { ...c, program: student.major };
      });
      eligibility.assertSavedResults(catalog, rows);
      const evaluation=evaluateEligibility(catalog.criteria, rows);
      return { ...evaluation, preliminary:true, submission_open:catalog.submission_open,
        submission_message:catalog.submission_message, can_submit:catalog.submission_open && evaluation.can_submit };
    });
    return res.json({ success: true, data });
  } catch (error) { return toErrorResponse(error, res, 'ไม่สามารถประเมินคุณสมบัติได้'); }
};

exports.searchCompanies = async (req, res) => {
  const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (query.length < 2) return res.status(200).json({ success: true, data: [] });
  try {
    const companies = await Company.findAll({
      where: { ...companyVisibilityWhere(sequelize), name: { [Op.iLike]: `%${query.replace(/[\\%_]/g, "\\$&")}%` } },
      attributes: ["id", "name", "province", "address_no", "moo", "subdistrict", "district"],
      order: [["name", "ASC"]], limit: 20,
    });
    return res.json({ success: true, data: companies.map(decorateCompany) });
  } catch (error) { return toErrorResponse(error, res, "Unable to search companies"); }
};

exports.checkCompanyDuplicate = async (req, res) => {
  const name = typeof req.query.name === "string" ? req.query.name.trim() : "";
  if (!name || name.length > 255) return res.status(400).json({ success: false, message: "Company name is required" });
  try {
    const normalized = name.replace(/\s+/gu, " ").toLocaleLowerCase("th-TH");
    const matches = await Company.findAll({
      where: { ...companyVisibilityWhere(sequelize), normalized_name: normalized },
      attributes: ["id", "name", "province", "address_no", "moo", "subdistrict", "district"],
      limit: 20,
    });
    return res.json({ success: true, data: matches.map(decorateCompany) });
  } catch (error) { return toErrorResponse(error, res, "Unable to check company duplicates"); }
};

exports.getPublishedJobPostingForCoopRequest = async (req, res) => {
  try {
    const id = normalizeOptionalUuid(req.params.id, "job_posting_id");
    if (!id) throw Object.assign(validationError("job_posting_id must be a valid identifier"), { code: "COOP_REFERENCE_INVALID" });
    const job = await JobPosting.findOne({ where: { id, ...publishedJobWhere() }, attributes: ["id", "title", "company_id", "quota"], include: [{ model: Company, as: "company", required: true, where: companyVisibilityWhere(sequelize), attributes: ["id", "name", "province", "address_no", "moo", "subdistrict", "district"] }] });
    if (!job || !job.company) return res.status(404).json({ success: false, code: "JOB_POSTING_UNAVAILABLE", message: "Published job posting was not found" });
    const [plain] = await require('../services/jobCapacity.service').attachCapacity(require('../models'), [job]);
    return res.json({ success: true, data: { ...plain, company: decorateCompany(plain.company) } });
  } catch (error) { return toErrorResponse(error, res, "Unable to load job posting"); }
};

exports.cancelCoopRequest = async (req, res) => {
  let transaction;

  try {
    transaction = await sequelize.transaction({ isolationLevel: 'READ COMMITTED' });
    await sequelize.query("SET LOCAL lock_timeout='5s'", { transaction });
    const reference = await findOwnedRequest(req.params.id, req.user.id, { transaction });
    await require('../services/jobCapacity.service').lockRequestJob(require('../models'), reference, transaction);
    // Capacity mutex first, then the existing Student -> Request order.
    await Student.findByPk(req.user.id, { transaction, lock: transaction.LOCK.UPDATE });
    const request = await findOwnedRequest(req.params.id, req.user.id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!request) {
      await transaction.rollback();
      transaction = null;
      return res.status(404).json({ success: false, message: "ไม่พบคำร้องสหกิจศึกษา" });
    }
    if (!CANCELLABLE_STATUSES.has(request.status)) {
      await transaction.rollback();
      transaction = null;
      return res.status(400).json({
        success: false,
        message: "คำร้องนี้ไม่สามารถยกเลิกได้ในสถานะปัจจุบัน",
      });
    }

    const fromStatus = request.status;
    request.status = "cancelled";
    request.cancelled_at = new Date();
    await request.save({ transaction });
    await CoopRequestReview.create({coop_request_id: request.id, actor_role: 'student', student_id: req.user.id,
      teacher_id: null, department_staff_id: null, from_status: fromStatus, to_status: 'cancelled', decision: 'cancel', reason: 'Cancelled by student'}, {transaction});
    const cancelledRequest = await findOwnedRequest(request.id, req.user.id, {
      transaction,
      include: [DELIVERY_METHOD_INCLUDE],
    });
    const responseData = cancelledRequest.toJSON ? cancelledRequest.toJSON() : cancelledRequest;
    await transaction.commit();
    transaction = null;
    return res.status(200).json({
      success: true,
      message: "ยกเลิกคำร้องสหกิจศึกษาเรียบร้อยแล้ว",
      data: responseData,
    });
  } catch (error) {
    if (transaction && !transaction.finished) {
      await transaction.rollback();
    }
    return toErrorResponse(error, res, "เกิดข้อผิดพลาดในการยกเลิกคำร้องสหกิจศึกษา");
  }
};
