const { messages } = require('../services/coopAdvisorAssignmentPolicy');

function createCoopAdvisingController(service, { admin = false } = {}) {
  const context = req => ({ role: admin ? 'super_admin' : req.user.role, claims: req.user });
  const handle = (action, created = false) => async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try { res.status(created ? 201 : 200).json({ success: true, data: await action(req, context(req)) }); }
    catch (error) {
      const pg = error.original?.code || error.parent?.code;
      const missing = ['42P01', '42703'].includes(pg);
      const status = missing ? 503 : ['23503', '23505', '40001', '40P01', '55P03'].includes(pg) ? 409
        : error.name === 'SequelizeUniqueConstraintError' ? 409 : ['23514', '22P02'].includes(pg) || error.name === 'SequelizeValidationError' ? 400
          : [400, 401, 403, 404, 409, 503].includes(error.status) ? error.status : 500;
      const advisorCode = Object.hasOwn(messages, error.code) || error.code === 'ADVISOR_CONFIRMED';
      res.status(status).json({ success: false, code: missing ? 'WEEK5_ACTIVATION_REQUIRED' : advisorCode ? error.code : `WEEK5_${status}`,
        message: missing ? 'บริการจัดสรรอาจารย์ยังไม่พร้อม กรุณาติดต่อผู้ดูแลระบบ' : error.status ? error.message : status === 409 ? 'ข้อมูลเปลี่ยนหรือมีข้อมูลอ้างอิง กรุณาโหลดสถานะล่าสุด' : status === 400 ? 'ข้อมูลไม่ผ่านข้อกำหนด' : 'ไม่สามารถดำเนินการ Week 5 ได้' });
    }
  };
  return {
    options: handle((req, c) => service.options(c)),
    summary: handle((req, c) => service.summary(c, req.query)),
    teachers: handle((req, c) => service.teacherDirectory(c, req.query)),
    students: handle((req, c) => service.list(c, req.query)),
    student: handle((req, c) => service.detail(c, req.params.id, 'students', req.query)),
    history: handle((req, c) => service.historyList(c, req.params.id, req.query)),
    classAdvisor: handle((req, c) => service.classAdvisor(c, req.params.id, req.body)),
    clearClassAdvisor: handle((req, c) => service.classAdvisor(c, req.params.id, { ...req.body, teacher_id: null })),
    legacyAssignment: action => handle((req, c) => service.legacyAssignment(c, req.params.id, req.params.type, action, req.body)),
    requests: handle((req, c) => service.list(c, req.query, 'requests')),
    request: handle((req, c) => service.detail(c, req.params.id, 'requests', req.query)),
    requestHistory: handle((req, c) => service.requestHistory(c, req.params.id, req.query)),
    create: handle((req, c) => service.create(c, req.body), true),
    mutate: action => handle((req, c) => service.mutate(c, req.params.id, action, req.body)),
    chairmen: handle((req, c) => service.chairmen(c, req.query)),
    chairman: handle((req, c) => service.chairmanDetail(c, req.params.id)),
    chairmanHistory: handle((req, c) => service.chairmanHistory(c, req.params.id, req.query)),
    chairmanCreate: handle((req, c) => service.manageChairman(c, null, 'create', req.body), true),
    chairmanMutate: action => handle((req, c) => service.manageChairman(c, req.params.id, action, req.body)),
  };
}
module.exports = { createCoopAdvisingController };
