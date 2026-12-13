const { authorizeActor } = require('./unifiedAuth.service');
const { assertAccountAccess } = require('./adminAccountAccess.service');

// Read-only display context, using the same current class-advisor department
// as roleWorkflow.headStudentScope. This never assigns a reviewer or changes RBAC.
async function readDepartmentHead(models, student, { transaction } = {}) {
  const context = { resolution: 'missing_advisor_department', department: null, current_responsible_head: null };
  if (!student?.advisor_teacher_id) return context;
  const advisor = await models.Teacher.findByPk(student.advisor_teacher_id, {
    attributes: ['id', 'department'], transaction,
  });
  if (!advisor?.department?.trim()) return context;
  context.department = advisor.department;
  const candidates = await models.Teacher.findAll({
    where: { department: advisor.department, is_department_head: true, status: 'active' },
    attributes: ['id', 'academic_title', 'first_name', 'last_name', 'position', 'department', 'status', 'is_department_head'],
    transaction,
  });
  const eligible = [];
  for (const candidate of candidates) {
    try {
      authorizeActor(candidate, 'teacher');
      await assertAccountAccess(models, 'teacher', candidate.id, { transaction });
      eligible.push(candidate);
    } catch (error) {
      if (error.code !== 'ACCOUNT_UNAUTHORIZED') throw error;
    }
  }
  context.resolution = eligible.length === 1 ? 'resolved' : eligible.length ? 'ambiguous' : 'missing_head';
  if (eligible.length === 1) {
    context.current_responsible_head = Object.fromEntries(
      ['id', 'academic_title', 'first_name', 'last_name', 'position', 'department'].map(field => [field, eligible[0][field]]),
    );
  }
  return context;
}

async function requireDepartmentHead(models, student, transaction) {
  const context = await readDepartmentHead(models, student, { transaction });
  // Multiple eligible heads retain the existing department scope; no reviewer is assigned here.
  if (!['resolved', 'ambiguous'].includes(context.resolution)) throw Object.assign(new Error('ยังไม่มีหัวหน้าภาควิชาที่พร้อมรับพิจารณา กรุณาติดต่อเจ้าหน้าที่ก่อนยื่นคำร้อง'),
    { status: 409, code: 'COOP_DEPARTMENT_HEAD_NOT_READY' });
  return context;
}
module.exports = { readDepartmentHead, requireDepartmentHead };
