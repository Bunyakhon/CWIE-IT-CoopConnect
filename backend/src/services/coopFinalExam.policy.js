const topicPolicy = require('./coopTopicExam.policy');
const { FINAL_EXAM_PERMISSION } = require('./superAdmin.policy');
const { fail } = require('./coopTopicExam.rules');

const contexts = new WeakSet();

function requireFinalAdmin(principal) {
  if (principal?.is_active !== true || !Array.isArray(principal.permissions) || !principal.permissions.includes(FINAL_EXAM_PERMISSION)) {
    fail('บัญชี Admin ไม่มีสิทธิ์เฉพาะสำหรับจัดตารางสอบจบ', 403, 'FINAL_EXAM_CAPABILITY_REQUIRED');
  }
}

async function managerContext(req, models) {
  const context = await topicPolicy.managerContext(req, models, requireFinalAdmin);
  topicPolicy.assertManagerSession(context);
  contexts.add(context);
  return context;
}

function assertSession(context) {
  if (!contexts.has(context)) fail('ไม่มีสิทธิ์จัดตารางสอบจบ', 403, 'FINAL_EXAM_FORBIDDEN');
  return topicPolicy.assertManagerSession(context);
}

async function revalidate(context, models, transaction) {
  assertSession(context);
  return topicPolicy.revalidateManager(context, models, transaction);
}

module.exports = { managerContext, assertSession, revalidate };
