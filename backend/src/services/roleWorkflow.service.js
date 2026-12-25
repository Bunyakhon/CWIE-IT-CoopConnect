const models = require("../models");
const { Op, QueryTypes, fn, col, where: sqlWhere, Transaction } = require("sequelize");
const {
  WorkflowError,
  uuid,
  decisionPayload,
  teacherUpdate,
  teacherSelfProfile,
  text,
  page,
  object,
} = require("../validators/roleWorkflow.validator");
const {
  TEACHER_PROFILE_FIELDS,
  toSafeTeacherProfile,
} = require("./teacherAuth.service");
const { toSafeDepartmentStaffProfile } = require("./staffAuth.service");
const {prerequisiteInclude} = require('./coopPrerequisites');
const { createAcademicService } = require('./coopAcademic.service');
const { teacherPage } = require('./teacherSearch.service');
const { ROLE_APPROVAL_STAGES: STAGES } = require('./coopRequestApproval.rules');
const { reviewReadOptions, normalizeReview } = require('./coopRequestReview.compat');
const documentRead = require('./coopDocumentRead.service');
const { coopCancellationReadiness } = require('./coopCancellationReadiness');

const REQUEST_STATUSES = [
  "submitted",
  "staff_review",
  "advisor_review",
  "department_head_review",
  "approved",
  "document_issued",
  "in_progress",
  "rejected",
  "cancelled",
];
const STAFF_REVIEW_STATUSES = ['submitted', 'staff_review', 'advisor_review', 'department_head_review'];
const STAFF_POST_APPROVAL_CANCELLABLE_STATUSES = ['approved', 'document_issued'];
const STAFF_CANCELLABLE_STATUSES = [...STAFF_REVIEW_STATUSES, ...STAFF_POST_APPROVAL_CANCELLABLE_STATUSES];
const CANCELLATION_REASONS = {
  F02_WORK_STARTED: 'ยกเลิกคำร้องไม่ได้ เนื่องจากเริ่มปฏิบัติงานแล้ว',
  F02_STATUS_NOT_CANCELLABLE: 'คำร้องนี้ไม่สามารถยกเลิกได้ในสถานะปัจจุบัน',
  F02_ACTOR_SCHEMA_NOT_READY: 'ระบบยังไม่พร้อมบันทึกผู้ดำเนินการยกเลิกคำร้อง กรุณาติดต่อผู้ดูแลระบบ',
  F02_TRANSITION_SCHEMA_NOT_READY: 'ระบบยังไม่พร้อมบันทึกการเปลี่ยนสถานะเพื่อยกเลิกคำร้องในขั้นตอนนี้ กรุณาติดต่อผู้ดูแลระบบ',
};
function cancellationState(request, readiness) {
  const postApproval = STAFF_POST_APPROVAL_CANCELLABLE_STATUSES.includes(request.status);
  let code;
  if (request.status === 'in_progress' || (postApproval && request.started_at != null)) code = 'F02_WORK_STARTED';
  else if (!STAFF_CANCELLABLE_STATUSES.includes(request.status)) code = 'F02_STATUS_NOT_CANCELLABLE';
  else if (!readiness.typedActor) code = 'F02_ACTOR_SCHEMA_NOT_READY';
  // Missing started_at is not evidence that an approved placement has not begun.
  else if (!readiness.review || (postApproval && (!readiness.postApproval || request.started_at !== null))) code = 'F02_TRANSITION_SCHEMA_NOT_READY';
  return { allowed: !code, expected_status: request.status, expected_updated_at: request.updatedAt,
    ...(code ? { reason_code: code, reason: CANCELLATION_REASONS[code] } : {}) };
}
function staffCancellationPayload(body) {
  const invalid = message => Object.assign(new WorkflowError(message, 400), { code: 'F02_INVALID_CANCEL_PAYLOAD' });
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(key => !['reason', 'expected_status', 'expected_updated_at'].includes(key)))
    throw invalid('ข้อมูลคำขอยกเลิกไม่ถูกต้อง กรุณาโหลดรายละเอียดล่าสุดแล้วลองอีกครั้ง');
  const { reason, expected_status: status, expected_updated_at: updatedAt } = body;
  const time = typeof updatedAt === 'string' ? Date.parse(updatedAt) : NaN;
  if (!Object.hasOwn(body, 'expected_status') || !Object.hasOwn(body, 'expected_updated_at')
    || !REQUEST_STATUSES.includes(status) || typeof updatedAt !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(updatedAt) || !Number.isFinite(time)
    || new Date(time).toISOString() !== updatedAt)
    throw invalid('กรุณาโหลดรายละเอียดล่าสุดและส่ง expected_status กับ expected_updated_at ให้ครบและถูกต้องก่อนยกเลิกคำร้อง');
  if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 2000)
    throw invalid('กรุณาระบุเหตุผลการยกเลิกไม่เกิน 2000 ตัวอักษร');
  return { reason: reason.trim(), status, time };
}
const JOB_STATUSES = [
  "pending_email_verification",
  "pending_review",
  "published",
  "rejected",
  "withdrawn",
  "expired",
];
const STUDENT_FIELDS = [
  "id",
  "student_id",
  "first_name",
  "last_name",
  "email",
  "major",
  "track",
  "status",
  "advisor_teacher_id",
  "coop_advisor_teacher_id",
];

function createRoleWorkflowService(m = models, { adminClaims = null, staffClaims = null } = {}) {
  const academic = createAcademicService(m);
  async function actor(role, id, transaction, lock) {
    if (role === 'department_staff' && staffClaims) {
      if (id !== staffClaims.id) throw new WorkflowError('Workspace identity mismatch', 403);
      const principal = await require('./coopWorkspaceAccess').resolveStaffActor(m, staffClaims, transaction, !!lock);
      return principal.role === 'department_staff' ? principal.record : principal;
    }
    // An Admin read context must never be reused as a Teacher/Staff writer.
    if (adminClaims && (role !== 'super_admin' || id !== adminClaims.id))
      throw new WorkflowError('Admin workspace cannot act as another business actor', 403);
    if (role === 'super_admin') {
      const { authorizeAdminWorkspace } = require('./superAdminWorkspaceAccess');
      return authorizeAdminWorkspace(m, adminClaims, { transaction, lock });
    }
    uuid(id, "actor id");
    const record =
      role === "department_staff"
        ? await m.DepartmentStaff.findOne({
            where: { id, is_active: true },
            attributes: ["id", "first_name", "last_name", "first_name_en", "last_name_en", "position", "department", "email", "is_active"],
            transaction,
            lock,
          })
        : await m.Teacher.findOne({
            where: { id, status: "active" },
            attributes: TEACHER_PROFILE_FIELDS,
            transaction,
            lock,
          });
    if (
      !record ||
      (role === "department_head" &&
        (!record.is_department_head || !record.department?.trim()))
    )
      throw new WorkflowError("Actor is no longer authorized", 403);
    return record;
  }
  async function headStudentScope(head, student, transaction, lock = false) {
    // Students have no department column. The explicit class-advisor relationship
    // supplies the department scope; do not infer it from free-text major names.
    const advisor =
      student.advisor_teacher_id &&
      (await m.Teacher.findByPk(student.advisor_teacher_id, {
        attributes: ["id", "department"],
        transaction,
        ...(lock ? { lock: transaction.LOCK.SHARE } : {}),
      }));
    if (!advisor || advisor.department !== head.department)
      throw new WorkflowError("Student is outside this department", 403);
  }
  async function authorizeRequest(role, currentActor, student, transaction) {
    if (role === "teacher" && student.advisor_teacher_id !== currentActor.id)
      throw new WorkflowError(
        "Only the student's selected class advisor may review this request",
        403,
      );
    if (role === "department_head")
      await headStudentScope(currentActor, student, transaction);
  }
  function studentInclude(where, role) {
    return {
      model: m.Student,
      as: "student",
      attributes: role !== "department_staff" ? STUDENT_FIELDS.filter(field => !["email", "track", "status"].includes(field)) : STUDENT_FIELDS,
      ...(['teacher', 'department_head'].includes(role) ? { include: [{ model: m.Teacher, as: "advisorTeacher", attributes: ["id", "academic_title", "first_name", "last_name"] }] } : {}),
      required: true,
      ...(where ? { where } : {}),
    };
  }
  function reviewInclude() {
    return {
      model: m.CoopRequestReview, as: "reviews", separate: true,
      ...reviewReadOptions(m),
      order: [["created_at", "ASC"], ["id", "ASC"]],
    };
  }
  async function listRequests(role, actorId, query) {
    const currentActor = await actor(role, actorId);
    if (role === 'department_staff') return staffTrackingPage(query);
    const status =
      query.status === undefined ? (role === 'teacher' ? 'all' : role === 'department_staff' ? REQUEST_STATUSES : STAGES[role].from) : query.status;
    if (
      query.status !== undefined &&
      (typeof status !== "string" || (!(role === 'teacher' && status === 'all') && !REQUEST_STATUSES.includes(status)))
    )
      throw new WorkflowError("Unsupported request status");
    let where;
    if (role === "teacher") where = { advisor_teacher_id: actorId };
    if (role === 'teacher') {
      const result = await teacherPage(m, 'coop', actorId, { ...query, status }, async (ids, transaction) => {
        const requests = await m.CoopRequest.findAll({ where: { id: { [Op.in]: ids } },
          include: [studentInclude(where, role), prerequisiteInclude(m), { model: m.CoopAcademicPeriod, as: 'academicPeriod' }],
          order: [['submitted_at', 'ASC'], ['id', 'ASC']], transaction });
        return academic.attach(requests, { transaction });
      });
      return query.metadata === '1' ? result : result.rows;
    }
    if (role === "department_head") {
      const advisors = await m.Teacher.findAll({
        where: { department: currentActor.department },
        attributes: ["id"],
      });
      where = { advisor_teacher_id: { [Op.in]: advisors.map((t) => t.id) } };
    }
    const requestWhere = { status };
    if (role === 'department_staff' && query.search !== undefined) {
      const search = text(query.search, 'search', 100).replace(/[\\%_]/g, '\\$&');
      requestWhere[Op.or] = ['company_name', '$student.student_id$', '$student.first_name$', '$student.last_name$']
        .map(field => ({ [field]: { [Op.iLike]: `%${search}%` } }));
    }
    const requests = await m.CoopRequest.findAll({
      where: requestWhere,
      include: [studentInclude(where, role), prerequisiteInclude(m), { model: m.CoopAcademicPeriod, as: 'academicPeriod' }, ...(role === "department_head" ? [reviewInclude()] : [])],
      order: [
        ["submitted_at", "ASC"],
        ["id", "ASC"],
      ],
      ...page(query),
    });
    return academic.attach(requests.map(request => {
      const row = request.toJSON();
      return { ...row, ...(row.reviews ? { reviews: row.reviews.map(normalizeReview) } : {}) };
    }));
  }
  async function staffTrackingPage(query) {
    object(query, ['status', 'search', 'academic_year', 'semester', 'period', 'program', 'document_type', 'document_status', 'metadata', 'offset', 'limit'], { empty: true });
    if (query.status !== undefined && !REQUEST_STATUSES.includes(query.status)) throw new WorkflowError('สถานะคำร้องไม่ถูกต้อง');
    if (query.metadata !== undefined && query.metadata !== '1') throw new WorkflowError('รูปแบบรายการไม่ถูกต้อง');
    const filters = documentRead.trackingFilters(m, query), pagination = page(query);
    const requestWhere = { ...filters.requestWhere, ...(query.status ? { status: query.status } : {}) };
    if (filters.predicate) requestWhere[Op.and] = [filters.predicate];
    if (query.search !== undefined) {
      const pattern = `%${text(query.search, 'search', 100).replace(/[\\%_]/g, '\\$&')}%`;
      requestWhere[Op.or] = ['company_name', '$student.student_id$', '$student.first_name$', '$student.last_name$']
        .map(field => ({ [field]: { [Op.iLike]: pattern } }));
      requestWhere[Op.or].push(sqlWhere(fn('concat', col('student.first_name'), ' ', col('student.last_name')), { [Op.iLike]: pattern }));
    }
    // Existing Staff role has access to this queue; C04 grant scopes stay in C04's own API.
    // Keep totals and rows in one snapshot; no second workflow or persisted counters.
    return m.sequelize.transaction({ isolationLevel: 'REPEATABLE READ', readOnly: true }, async transaction => {
      const include = [studentInclude(filters.studentWhere, 'department_staff'), filters.period];
      const requests = await m.CoopRequest.findAll({ where: requestWhere,
        include: [...include, prerequisiteInclude(m), documentRead.documentInclude(m)],
        order: [['submitted_at', 'DESC'], ['id', 'ASC']], subQuery: false, ...pagination, transaction });
      const readiness = requests.length ? await coopCancellationReadiness(m, transaction) : null;
      const rows = await academic.attach(requests.map(request => ({ ...request.toJSON(), cancellation: cancellationState(request, readiness) })), { transaction });
      if (query.metadata !== '1') return rows; // Preserve existing array consumers.
      const count = condition => m.CoopRequest.count({ where: condition ? { [Op.and]: [requestWhere, condition] } : requestWhere,
        include, distinct: true, col: 'id', transaction });
      const generated = documentType => m.sequelize.literal(`EXISTS (SELECT 1 FROM public.coop_documents d WHERE d.coop_request_id="CoopRequest".id AND d.document_type='${documentType}' AND d.status='generated')`);
      const [total, pending, cancelled, cooperation, placement, years, programs] = await Promise.all([
        count(), count({ status: { [Op.in]: STAFF_REVIEW_STATUSES } }), count({ status: 'cancelled' }),
        count(generated('cooperation')), count(generated('placement')),
        m.CoopAcademicPeriod.findAll({ attributes: ['academic_year', 'semester'], order: [['academic_year', 'DESC'], ['semester', 'ASC']], transaction }),
        m.Student.findAll({ attributes: ['major'], where: { major: { [Op.ne]: null } }, group: ['major'], order: [['major', 'ASC']], transaction }),
      ]);
      return { rows, total, ...pagination, summary: { total, pending, cancelled, cooperation, placement },
        filters: { years: [...new Set(years.map(row => row.academic_year))], periods: years.map(row => ({ academic_year: row.academic_year, semester: row.semester })), programs: programs.map(row => row.major).filter(Boolean) } };
    });
  }
  async function requestDetail(role, actorId, id) {
    uuid(id);
    // Keep the request, scope, separate prerequisite queries, reviews and latest
    // academic state in one MVCC snapshot. No row locks or write-workflow changes.
    return m.sequelize.transaction({ isolationLevel: 'REPEATABLE READ', readOnly: true }, async transaction => {
      const currentActor = await actor(role, actorId, transaction);
      const request = await m.CoopRequest.findByPk(id, {
        transaction,
        include: [
          studentInclude(undefined, role),
          {
            model: m.CoopRequestDeliveryMethod,
            as: "deliveryMethods",
            attributes: ["id", "method"],
          },
          { model: m.Company, as: "company" },
          { model: m.JobPosting, as: "jobPosting" },
          { model: m.CoopAcademicPeriod, as: 'academicPeriod' },
          prerequisiteInclude(m),
          ...(role === 'department_staff' ? [documentRead.documentInclude(m)] : []),
        ],
      });
      if (!request) throw new WorkflowError("Coop request was not found", 404);
      await authorizeRequest(role, currentActor, request.student, transaction);
      const reviews = await m.CoopRequestReview.findAll({
        transaction,
        where: { coop_request_id: id },
        ...reviewReadOptions(m),
        order: [
          ["created_at", "ASC"],
          ["id", "ASC"],
        ],
      });
      return { request: (await academic.attach([request], { history: true, transaction }))[0], reviews: reviews.map(normalizeReview),
        ...(role === 'department_staff' ? { cancellation: cancellationState(request, await coopCancellationReadiness(m, transaction)),
          document_revisions: await documentRead.documentRevisions(m, request.documents || [], transaction) } : {}) };
    });
  }
  const classApproval = { actor_role: 'teacher', teacher_id: { [Op.ne]: null }, decision: 'approve', from_status: 'advisor_review', to_status: 'department_head_review' };
  async function headBulkSnapshot(claims) {
    return m.sequelize.transaction({ isolationLevel: 'REPEATABLE READ' }, async transaction => {
      const head = await directoryHead(claims?.id, claims, transaction);
      const advisors = await m.Teacher.findAll({ attributes: ['id'], where: { department: head.department }, transaction });
      const rows = await m.CoopRequest.findAll({
        attributes: ['id', 'updatedAt'], where: { status: 'department_head_review' }, transaction,
        include: [
          { model: m.Student, as: 'student', attributes: ['id', 'advisor_teacher_id'], required: true,
            where: { advisor_teacher_id: { [Op.in]: advisors.map(row => row.id) } } },
          { model: m.CoopRequestReview, as: 'reviews', attributes: ['id'], required: true, where: classApproval },
        ],
        order: [['id', 'ASC']],
      });
      const items = rows.map(row => ({ id: row.id, stamp: new Date(row.updatedAt).getTime(), advisor: row.student.advisor_teacher_id,
        evidence: row.reviews.map(review => review.id).sort()[0] }));
      const revision = require('node:crypto').createHash('sha256').update(JSON.stringify([head.id, head.department, items])).digest('hex');
      return { department: head.department, revision, items };
    });
  }
  async function previewHeadBulkApproval(claims) {
    const { department, revision, items } = await headBulkSnapshot(claims);
    return { department, revision, count: items.length };
  }
  async function approveHeadBulk(claims, body) {
    if (typeof body?.expected_revision !== 'string' || !/^[a-f0-9]{64}$/.test(body.expected_revision) || Object.keys(body).length !== 1)
      throw new WorkflowError('ต้องยืนยันรายการคำร้องที่ตรวจสอบล่าสุด', 400);
    const snapshot = await headBulkSnapshot(claims);
    if (body.expected_revision !== snapshot.revision) throw new WorkflowError('รายการคำร้องเปลี่ยนแล้ว กรุณาตรวจสอบจำนวนใหม่ก่อนยืนยัน', 409);
    const approved = [], unsuccessful = [];
    // Each approval has its own transaction and uses the same audit and lock order as single approval.
    for (const item of snapshot.items) {
      try {
        await reviewRequest('department_head', claims.id, item.id, 'approve', {}, { claims, department: snapshot.department, ...item });
        approved.push(item.id);
      } catch (error) {
        const conflict = error.name === 'SequelizeUniqueConstraintError' || ['40001', '40P01', '55P03'].includes(error.original?.code || error.parent?.code);
        const status = [400, 401, 403, 404, 409, 503].includes(error.status) ? error.status : conflict ? 409 : 500;
        unsuccessful.push({ id: item.id, status });
      }
    }
    return { attempted: snapshot.items.length, approved, unsuccessful };
  }
  async function reviewRequest(role, actorId, id, decision, body, bulk = null) {
    if (role === 'department_staff' && decision !== 'cancel') throw new WorkflowError('Staff cannot approve or forward Coop Requests', 403);
    uuid(id);
    const cancellation = role === 'department_staff' && decision === 'cancel';
    const command = cancellation ? staffCancellationPayload(body) : null;
    const reason = cancellation ? command.reason : decisionPayload(body, decision);
    const stage = role === 'department_staff' ? {from: STAFF_CANCELLABLE_STATUSES, next: 'cancelled'} : STAGES[role];
    if (!stage || !(role === 'department_staff' ? ['cancel'] : ['approve','reject']).includes(decision))
      throw new WorkflowError("Unsupported review decision");
    return m.sequelize.transaction({ isolationLevel: 'READ COMMITTED' }, async (transaction) => {
      const currentActor = bulk ? await directoryHead(actorId, bulk.claims, transaction) : await actor(
        role,
        actorId,
        transaction,
        transaction.LOCK.SHARE,
      );
      // Capacity mutex first, then the existing Student -> Request order.
      const reference = await m.CoopRequest.findByPk(id, {
        attributes: ["student_id", "job_posting_id"],
        transaction,
      });
      if (!reference)
        throw new WorkflowError("Coop request was not found", 404);
      await require('./jobCapacity.service').lockRequestJob(m, reference, transaction);
      const student = await m.Student.findByPk(reference.student_id, {
        attributes: STUDENT_FIELDS,
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!student) throw new WorkflowError("Student was not found", 404);
      if (bulk) {
        if (currentActor.department !== bulk.department || student.advisor_teacher_id !== bulk.advisor)
          throw new WorkflowError('ขอบเขตคำร้องเปลี่ยนแล้ว', 409);
        await headStudentScope(currentActor, student, transaction, true);
      } else await authorizeRequest(role, currentActor, student, transaction);
      const request = await (decision === 'approve' ? m.CoopRequest.unscoped() : m.CoopRequest).findByPk(id, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!request) throw new WorkflowError('Coop request was not found', 404);
      if (bulk && (request.student_id !== student.id || request.job_posting_id !== reference.job_posting_id))
        throw new WorkflowError('ขอบเขตคำร้องเปลี่ยนแล้ว', 409);
      if (cancellation) {
        if (request.status !== command.status || new Date(request.updatedAt).getTime() !== command.time)
          throw Object.assign(new WorkflowError('คำร้องเปลี่ยนแปลงแล้ว กรุณาโหลดรายละเอียดล่าสุดก่อนยกเลิก', 409), { code: 'F02_REQUEST_CHANGED' });
        const state = cancellationState(request, await coopCancellationReadiness(m, transaction));
        if (!state.allowed) {
          const status = state.reason_code.endsWith('_SCHEMA_NOT_READY') ? 503 : 409;
          throw Object.assign(new WorkflowError(state.reason, status), { code: state.reason_code });
        }
      } else if (!stage.from.includes(request.status)) {
        throw new WorkflowError('Request is no longer awaiting this review stage', 409);
      }
      if (bulk) {
        if (new Date(request.updatedAt).getTime() !== bulk.stamp || !await m.CoopRequestReview.findOne({
          attributes: ['id'], where: { id: bulk.evidence, coop_request_id: id, ...classApproval }, transaction, lock: transaction.LOCK.SHARE,
        })) throw new WorkflowError('คำร้องหรือหลักฐานขั้นอาจารย์ที่ปรึกษาเปลี่ยนแล้ว', 409);
        await directoryHead(actorId, bulk.claims, transaction);
      }
      const fromStatus = request.status;
      if (decision === 'approve') await require('./coopEligibility.service').createEligibilityService(m).approval(request, student, transaction);
      const toStatus = decision === "reject" ? 'rejected' : stage.next;
      await request.update({ status: toStatus, ...(decision === 'cancel' ? {cancelled_at: new Date()} : {}) }, { transaction });
      const review = await m.CoopRequestReview.create(
        {
          coop_request_id: id,
          actor_role: currentActor.role === 'super_admin' ? 'super_admin' : role,
          super_admin_id: currentActor.role === 'super_admin' ? currentActor.id : null,
          teacher_id: role === "department_staff" ? null : actorId,
          department_staff_id: role === "department_staff" && currentActor.role !== "super_admin" ? actorId : null,
          from_status: fromStatus,
          to_status: toStatus,
          decision,
          reason,
        },
        { transaction },
      );
      if (bulk) await directoryHead(actorId, bulk.claims, transaction);
      return { request, review };
    });
  }
  async function listJobs(staffId, query) {
    await actor("department_staff", staffId);
    const status = query.status ?? "pending_review";
    if (!JOB_STATUSES.includes(status))
      throw new WorkflowError("Unsupported job status");
    return require('./jobCapacity.service').attachCapacity(m, await m.JobPosting.findAll({
      where: { status, archived_at:null },
      include: [
        { model: m.Company, as: "company" },
        { model: m.JobSubmission, as: "submission" },
        { model: m.JobPostingWorkMode, as: "workModes", attributes: ["mode"] },
      ],
      order: [
        ["submitted_at", "ASC"],
        ["id", "ASC"],
      ],
      ...page(query),
    }));
  }
  async function jobDetail(staffId, id) {
    uuid(id);
    await actor("department_staff", staffId);
    const job = await m.JobPosting.findByPk(id, {
      include: [
        { model: m.Company, as: "company" },
        { model: m.JobSubmission, as: "submission" },
        { model: m.JobPostingWorkMode, as: "workModes", attributes: ["mode"] },
      ],
    });
    if (!job || job.archived_at) throw new WorkflowError("Job posting was not found", 404);
    const jobs = await m.JobPosting.findAll({
      where: { submission_id: job.submission_id, archived_at:null },
      include: [
        { model: m.JobPostingWorkMode, as: "workModes", attributes: ["mode"] },
      ],
      order: [["id", "ASC"]],
    });
    const reviews = await require('./jobReview.service').reviewHistory(m, id);
    return { job, jobs, reviews };
  }
  async function reviewJob(claims, id, decision, body) {
    return require('./jobReview.service').createJobReviewService(m).review({ role: (await require('./coopWorkspaceAccess').resolveStaffActor(m, claims)).role, claims }, id, decision, body);
  }
  async function listTeachers(headId, query = {}) {
    object(query, ['q', 'major', 'majorState', 'status', 'department', 'limit', 'offset', 'page', 'pageSize'], { empty: true });
    for (const key of ['limit', 'offset']) {
      if (query[key] !== undefined && !['string', 'number'].includes(typeof query[key]))
        throw new WorkflowError('Invalid pagination');
    }
    const legacy = query.limit !== undefined || query.offset !== undefined;
    if (legacy && (query.page !== undefined || query.pageSize !== undefined))
      throw new WorkflowError('Use either page/pageSize or limit/offset');
    const positiveInteger = (value, fallback) => {
      if (value === undefined) return fallback;
      if (!['string', 'number'].includes(typeof value) || !/^[1-9]\d*$/.test(String(value)) || !Number.isSafeInteger(Number(value)))
        throw new WorkflowError('Invalid pagination');
      return Number(value);
    };
    const requestedPage = positiveInteger(query.page, 1), pageSize = positiveInteger(query.pageSize, 10);
    if (!legacy && ![10, 15, 20, 25, 50].includes(pageSize)) throw new WorkflowError('Unsupported page size');
    if (query.majorState !== undefined && (query.majorState !== 'unassigned' || query.major !== undefined))
      throw new WorkflowError('Unsupported major filter');
    const pagination = legacy ? page(query) : null;
    return m.sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async transaction => {
      const head = await actor('department_head', headId, transaction, transaction.LOCK.SHARE);
      const where = { department: head.department };
      if (query.department !== undefined && text(query.department, 'department') !== head.department)
        throw new WorkflowError('Department is outside your scope', 403);
      if (query.major !== undefined) where.major = text(query.major, 'major');
      if (query.majorState === 'unassigned') where[Op.and] = [{ [Op.or]: [
        { major: null }, sqlWhere(fn('btrim', col('major')), ''),
      ] }];
      if (query.status !== undefined) {
        if (!['active', 'inactive'].includes(query.status)) throw new WorkflowError('Unsupported teacher status');
        where.status = query.status;
      }
      if (query.q !== undefined) {
        const q = text(query.q, 'q', 100).replace(/[\\%_]/g, '\\$&');
        where[Op.or] = ['first_name', 'last_name', 'email'].map(key => ({ [key]: { [Op.iLike]: `%${q}%` } }));
      }
      const readOptions = { where, attributes: TEACHER_PROFILE_FIELDS,
        order: [['first_name', 'ASC'], ['id', 'ASC']], transaction };
      // Explicit legacy limit/offset callers retain their array response.
      if (legacy) return m.Teacher.findAll({ ...readOptions, ...pagination });
      // Count and rows share one snapshot so concurrent edits cannot disagree within this response.
      const totalItems = await m.Teacher.count({ where, transaction });
      const totalPages = Math.ceil(totalItems / pageSize);
      const currentPage = Math.min(requestedPage, Math.max(1, totalPages));
      const items = await m.Teacher.findAll({ ...readOptions, limit: pageSize, offset: (currentPage - 1) * pageSize });
      return { items, pagination: { page: currentPage, pageSize, totalItems, totalPages } };
    });
  }
  async function teacherSummary(headId, query = {}) {
    object(query, [], { empty: true });
    return m.sequelize.transaction(async transaction => {
      const head = await actor('department_head', headId, transaction, transaction.LOCK.SHARE);
      // One aggregate statement covers the entire live department, without list filters/pagination.
      const counts = await m.Teacher.findAll({
        where: { department: head.department },
        attributes: ['status', [fn('COUNT', col('id')), 'count']],
        group: ['status'], raw: true, transaction,
      });
      const summary = { department: head.department, total: 0, active: 0, inactive: 0 };
      for (const row of counts) {
        const count = Number(row.count);
        summary.total += count;
        if (['active', 'inactive'].includes(row.status)) summary[row.status] = count;
      }
      return summary;
    });
  }
  async function staffTeacherScope(staffId, transaction) {
    const staff = await actor('department_staff', staffId, transaction, transaction.LOCK.SHARE);
    // Null/blank is not a global grant. Never infer department from email,
    // position, catalog grants or an unrelated Staff workflow.
    if (typeof staff.department !== 'string' || !staff.department.trim())
      throw new WorkflowError('Staff department scope is not assigned', 403);
    return staff.department;
  }
  async function listStaffTeachers(staffId, query = {}) {
    object(query, ['q', 'major', 'status', 'department', 'limit', 'offset', 'page', 'pageSize'], { empty: true });
    for (const key of ['limit', 'offset']) {
      if (query[key] !== undefined && !['string', 'number'].includes(typeof query[key]))
        throw new WorkflowError('Invalid pagination');
    }
    const legacy = query.limit !== undefined || query.offset !== undefined;
    if (legacy && (query.page !== undefined || query.pageSize !== undefined)) throw new WorkflowError('Use either page/pageSize or limit/offset');
    const integer = (value, fallback) => {
      if (value === undefined) return fallback;
      if (!['string', 'number'].includes(typeof value) || !/^[1-9]\d*$/.test(String(value)) || !Number.isSafeInteger(Number(value)))
        throw new WorkflowError('Invalid pagination');
      return Number(value);
    };
    const requestedPage = integer(query.page, 1), pageSize = integer(query.pageSize, 10);
    if (!legacy && ![10, 15, 20, 25, 50].includes(pageSize)) throw new WorkflowError('Unsupported page size');
    const pagination = legacy ? page(query) : null;
    return m.sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async transaction => {
      const department = await staffTeacherScope(staffId, transaction);
      const where = { department };
      if (query.department !== undefined && text(query.department, 'department') !== department)
        throw new WorkflowError('Department is outside your scope', 403);
      if (query.major !== undefined) where.major = text(query.major, 'major');
      if (query.status !== undefined) {
        if (!['active', 'inactive'].includes(query.status)) throw new WorkflowError('Unsupported teacher status');
        where.status = query.status;
      }
      if (query.q !== undefined) {
        const search = text(query.q, 'q', 100).replace(/[\\%_]/g, '\\$&');
        where[Op.or] = ['first_name', 'last_name', 'email'].map(key => ({ [key]: { [Op.iLike]: `%${search}%` } }));
      }
      const readOptions = { where, attributes: TEACHER_PROFILE_FIELDS,
        order: [['first_name', 'ASC'], ['id', 'ASC']], transaction };
      if (legacy) return m.Teacher.findAll({ ...readOptions, ...pagination });
      const totalItems = await m.Teacher.count({ where, transaction }), totalPages = Math.ceil(totalItems / pageSize);
      const currentPage = Math.min(requestedPage, Math.max(1, totalPages));
      const items = await m.Teacher.findAll({ ...readOptions, limit: pageSize, offset: (currentPage - 1) * pageSize });
      const { membershipReady } = require('./teacherAdminGrant.service');
      const memberships = items.length && await membershipReady(m, transaction)
        ? await m.SuperAdmin.findAll({ where: { teacher_id: { [Op.in]: items.map(row => row.id) } }, attributes: ['teacher_id', 'is_active'], transaction }) : [];
      const adminIds = new Set(memberships.map(row => row.teacher_id)), activeAdmins = new Set(memberships.filter(row => row.is_active).map(row => row.teacher_id));
      const rows = items.map(row => ({ ...toSafeTeacherProfile(row),
        can_reset_password: !row.is_department_head && !adminIds.has(row.id),
        can_deactivate: !row.is_department_head && row.status === 'active' && !activeAdmins.has(row.id) }));
      return { department, items: rows, pagination: { page: currentPage, pageSize, totalItems, totalPages } };
    });
  }
  async function staffTeacherDetail(staffId, teacherId) {
    uuid(teacherId);
    return m.sequelize.transaction(async transaction => {
      const department = await staffTeacherScope(staffId, transaction);
      const teacher = await m.Teacher.findOne({ where: { id: teacherId, department },
        attributes: TEACHER_PROFILE_FIELDS, transaction });
      // Missing and out-of-department IDs deliberately share the same response.
      if (!teacher) throw new WorkflowError('Teacher was not found', 404);
      const { membershipReady } = require('./teacherAdminGrant.service');
      const admin = await membershipReady(m, transaction) && !!await m.SuperAdmin.count({ where: { teacher_id: teacherId }, transaction });
      return { ...toSafeTeacherProfile(teacher), has_admin_membership: admin,
        can_reset_password: !teacher.is_department_head && !admin,
        password_reset_reason: teacher.is_department_head ? 'เจ้าหน้าที่รีเซ็ตรหัสผ่านบัญชีหัวหน้าภาควิชาไม่ได้'
          : admin ? 'เจ้าหน้าที่รีเซ็ตรหัสผ่านบัญชีผู้ดูแลระบบไม่ได้' : '' };
    });
  }
  async function updateOwnProfile(role, actorId, body) {
    if (!['teacher', 'department_head'].includes(role)) throw new WorkflowError('Teacher authorization is required', 403);
    const values = teacherSelfProfile(body);
    return m.sequelize.transaction(async transaction => {
      const teacher = await actor(role, actorId, transaction, transaction.LOCK.UPDATE);
      await teacher.update(values, { transaction, fields: Object.keys(values) });
      return toSafeTeacherProfile(teacher);
    });
  }
  async function profileOptions(role, actorId, transaction) {
    if (!['teacher', 'department_head'].includes(role)) throw new WorkflowError('Teacher authorization is required', 403);
    await actor(role, actorId, transaction);
    const [ready] = await m.sequelize.query("SELECT to_regclass('public.coop_prerequisite_catalog_programs') IS NOT NULL AS ready", { type: QueryTypes.SELECT, transaction });
    const rows = ready.ready ? await m.CoopPrerequisiteCatalogProgram.findAll({ attributes: ['program'], order: [['program', 'ASC']], transaction,
      ...(transaction ? { lock: transaction.LOCK.SHARE } : {}) }) : [];
    return { majors: rows.map(row => row.program), department_change_available: false };
  }
  async function directoryHead(headId, claims, transaction) {
    if (!claims || claims.id !== headId || claims.actor_type !== 'teacher' || claims.teacher_id !== headId || claims.role !== 'department_head')
      throw new WorkflowError('Head session is required', 403);
    if (!Number.isFinite(claims.iat) || !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000)
      throw new WorkflowError('Session หมดอายุ กรุณาเข้าสู่ระบบใหม่', 401);
    const head = await actor('department_head', headId, transaction, transaction.LOCK.SHARE);
    await require('./adminAccountAccess.service').assertAccountAccess(m, 'teacher', headId, { transaction, issuedAt: claims.iat });
    return head;
  }
  async function directoryProfile(teacher, transaction) {
    const { membershipReady } = require('./teacherAdminGrant.service');
    const admin = await membershipReady(m, transaction) && !!await m.SuperAdmin.count({ where: { teacher_id: teacher.id }, transaction });
    // Preserve PostgreSQL timestamp precision for CAS; never accept a client snapshot as authority.
    const [stamp] = await m.sequelize.query('SELECT extract(epoch FROM updated_at)::text AS revision FROM public.teachers WHERE id=:id',
      { replacements: { id: teacher.id }, type: QueryTypes.SELECT, transaction });
    const data = { ...toSafeTeacherProfile(teacher), has_admin_membership: admin, can_edit: !admin };
    data.version = '"' + require('node:crypto').createHash('sha256').update(JSON.stringify({ data, revision: stamp.revision })).digest('hex') + '"';
    return data;
  }
  async function headTeacherDetail(headId, teacherId, claims) {
    uuid(teacherId);
    return m.sequelize.transaction(async transaction => {
      await m.sequelize.query(require('./superAdmin.service').ADMIN_LOCK, { transaction });
      const head = await directoryHead(headId, claims, transaction);
      const teacher = await m.Teacher.findOne({ where: { id: teacherId, department: head.department },
        attributes: TEACHER_PROFILE_FIELDS, transaction, lock: transaction.LOCK.SHARE });
      if (!teacher) throw new WorkflowError('ไม่พบอาจารย์ในภาควิชาที่เข้าถึงได้', 404);
      return directoryProfile(teacher, transaction);
    });
  }
  async function updateTeacher(headId, teacherId, body, { claims, version } = {}) {
    uuid(teacherId);
    const values = teacherUpdate(body);
    if (typeof version !== 'string' || !/^"[a-f0-9]{64}"$/.test(version))
      throw new WorkflowError('กรุณาโหลดรายละเอียดล่าสุดก่อนบันทึก (If-Match is required)', 400);
    return m.sequelize.transaction(async transaction => {
      await m.sequelize.query(require('./superAdmin.service').ADMIN_LOCK, { transaction });
      const head = await directoryHead(headId, claims, transaction);
      const teacher = await m.Teacher.findOne({ where: { id: teacherId, department: head.department },
        attributes: TEACHER_PROFILE_FIELDS, transaction, lock: transaction.LOCK.UPDATE });
      if (!teacher) throw new WorkflowError('ไม่พบอาจารย์ในภาควิชาที่เข้าถึงได้', 404);
      const current = await directoryProfile(teacher, transaction);
      if (!current.can_edit) throw new WorkflowError('บัญชีผู้ดูแลระบบอ่านได้เท่านั้น ไม่อนุญาตให้แก้ไขผ่านหน้าจัดการอาจารย์', 403);
      if (current.version !== version) throw new WorkflowError('ข้อมูลเปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุดก่อนบันทึกอีกครั้ง', 409);
      if (values.major != null && values.major !== teacher.major) {
        const options = await profileOptions('department_head', headId, transaction);
        if (!options.majors.includes(values.major))
          throw Object.assign(new WorkflowError('กรุณาเลือกสาขาจาก Catalog ที่มีอยู่ในระบบ'), { field: 'major' });
      }
      const changed = Object.keys(values).filter(key => values[key] !== teacher[key]);
      if (changed.length) await teacher.update(Object.fromEntries(changed.map(key => [key, values[key]])), { transaction, fields: changed });
      // Existing durable audit tables require Staff/Admin actor FKs. Do not
      // impersonate either actor or write unrelated Week 5 business history.
      await directoryHead(headId, claims, transaction);
      return directoryProfile(teacher, transaction);
    });
  }
  async function assignProjectAdvisor(headId, studentId, body, claims) {
    // H03 compatibility route proposes an assignment; Teacher acceptance still
    // owns activation. Context comes from the authenticated Head router.
    if (!claims || claims.id !== headId || claims.role !== 'department_head') throw new WorkflowError('Head session is required', 403);
    require('../validators/coopAdvising.validator').object(body, ['teacher_id', 'academic_period_id', 'assignment_type', 'reason']);
    return require('./coopAdvising.service').createCoopAdvisingService(m).create({ role: 'department_head', claims },
      { ...body, student_id: studentId, assignment_type: body.assignment_type || 'project_advisor' });
  }
  async function profile(role, id) {
    const currentActor = await actor(role, id);
    if (role === 'department_staff' && currentActor.role === 'super_admin') return { id: currentActor.id, first_name: currentActor.first_name, last_name: currentActor.last_name, department: currentActor.department, is_active: true, workspace_actor: 'super_admin' };
    return role === "department_staff"
      ? toSafeDepartmentStaffProfile(currentActor)
      : toSafeTeacherProfile(currentActor);
  }
  return {
    profile,
    updateOwnProfile,
    profileOptions,
    listRequests,
    requestDetail,
    reviewRequest,
    previewHeadBulkApproval,
    approveHeadBulk,
    listJobs,
    jobDetail,
    reviewJob,
    listTeachers,
    teacherSummary,
    listStaffTeachers,
    staffTeacherDetail,
    updateTeacher,
    headTeacherDetail,
    assignProjectAdvisor,
  };
}
module.exports = { createRoleWorkflowService, STAGES };
