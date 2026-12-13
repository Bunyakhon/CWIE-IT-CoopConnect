const { DataTypes, Model, literal } = require('sequelize');
module.exports = sequelize => {
  class StaffTeacherRetentionClearance extends Model {}
  StaffTeacherRetentionClearance.init({
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    target_id: { type: DataTypes.UUID, allowNull: false }, // Retained after Teacher deletion.
    department: { type: DataTypes.STRING(255), allowNull: false },
    teacher_updated_at: { type: DataTypes.DATE, allowNull: false },
    control_version: { type: DataTypes.INTEGER, allowNull: false },
    control_revoked_before: { type: DataTypes.BIGINT, allowNull: false },
    policy_code: { type: DataTypes.STRING(80), allowNull: false },
    dependency_revision: { type: DataTypes.STRING(64), allowNull: false },
    approved_by: { type: DataTypes.UUID, allowNull: false, references: { model: 'super_admins', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
    createdAt: { type: DataTypes.DATE, field: 'created_at', allowNull: false, defaultValue: literal('now()') },
  }, { sequelize, modelName: 'StaffTeacherRetentionClearance', tableName: 'staff_teacher_retention_clearances', timestamps: true, updatedAt: false, underscored: true,
    indexes: [{ name: 'staff_retention_target', fields: ['target_id', 'created_at'] }] });
  return StaffTeacherRetentionClearance;
};
