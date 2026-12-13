// Shared event contract, existing storage adapters. Actor and event contents
// must be constructed by authorized services, never spread from request bodies.
// Timestamps remain owned by the existing models/database defaults.
function createAuditService(models) {
  function write(storage, event, transaction) {
    const { actor, action, resource, changes = {} } = event;
    if (storage === 'admin' && actor.role === 'super_admin') {
      return models.AdminAuditLog.create({ actor_id: actor.id, action,
        target_type: resource.type, target_id: resource.id, changes }, { transaction });
    }
    if (storage === 'staff_account' && actor.role === 'department_staff') {
      return models.StaffAccountAuditLog.create({ actor_type: actor.role, actor_id: actor.id,
        target_id: resource.id, department: event.department, action,
        request_id: event.requestId, result: event.result, reason: event.reason, changes }, { transaction });
    }
    if (storage === 'f05' && ['department_staff', 'super_admin'].includes(actor.role)) {
      return models.F05MutationAudit.create({
        department_staff_id: actor.role === 'department_staff' ? actor.id : null,
        super_admin_id: actor.role === 'super_admin' ? actor.id : null,
        action, target_type: resource.type, target_id: resource.id, resource_name: resource.name,
        before_snapshot: event.before, after_snapshot: event.after,
        reason: event.reason, request_id: event.requestId }, { transaction });
    }
    throw new TypeError('Unsupported audit storage or actor role');
  }
  return { write };
}

module.exports = { createAuditService };
