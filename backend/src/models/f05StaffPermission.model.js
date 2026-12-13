const { DataTypes, Model, literal } = require('sequelize');
module.exports = sequelize => {
  class F05StaffPermission extends Model {
    static associate(m) {
      this.belongsTo(m.DepartmentStaff, { as: 'staff', foreignKey: 'department_staff_id', onDelete: 'RESTRICT' });
      this.belongsTo(m.SuperAdmin, { as: 'grantor', foreignKey: 'granted_by', onDelete: 'RESTRICT' });
    }
  }
  F05StaffPermission.init({
    department_staff_id: { type: DataTypes.UUID, primaryKey: true },
    permissions: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    scope: { type: DataTypes.TEXT, allowNull: false, defaultValue: 'directory' },
    version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    granted_by: { type: DataTypes.UUID, allowNull: false },
    updatedAt: { type: DataTypes.DATE, field: 'updated_at', allowNull: false, defaultValue: literal('now()') },
  }, { sequelize, modelName: 'F05StaffPermission', tableName: 'f05_staff_permissions', underscored: true, timestamps: true, createdAt: false });
  return F05StaffPermission;
};
