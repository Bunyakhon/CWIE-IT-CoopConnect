const { DataTypes, Model, literal } = require('sequelize');
module.exports = sequelize => {
  class StaffAccountAuditLog extends Model {}
  StaffAccountAuditLog.init({
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    actor_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'department_staffs', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
    actor_type: { type: DataTypes.STRING(32), allowNull: false },
    target_id: { type: DataTypes.UUID, allowNull: false }, // Deliberately no Teacher FK: survives deletion.
    department: { type: DataTypes.STRING(255), allowNull: true }, // C04 uses explicit program grants; legacy Teacher audit still requires a department by CHECK.
    action: { type: DataTypes.STRING(80), allowNull: false },
    request_id: { type: DataTypes.UUID, allowNull: false },
    result: { type: DataTypes.STRING(16), allowNull: false },
    reason: { type: DataTypes.STRING(80), allowNull: false },
    changes: { type: DataTypes.JSONB, allowNull: false },
    createdAt: { type: DataTypes.DATE, field: 'created_at', allowNull: false, defaultValue: literal('now()') },
  }, { sequelize, modelName: 'StaffAccountAuditLog', tableName: 'staff_account_audit_logs', timestamps: true, updatedAt: false, underscored: true,
    indexes: [{ name: 'staff_audit_target_created', fields: ['target_id', 'created_at', 'id'] },
      { name: 'staff_audit_request', fields: ['request_id'], unique: true }] });
  return StaffAccountAuditLog;
};
