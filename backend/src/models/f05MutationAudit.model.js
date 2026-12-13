const { DataTypes, Model, literal } = require('sequelize');
module.exports = sequelize => {
  class F05MutationAudit extends Model {
    static associate(m) {
      this.belongsTo(m.DepartmentStaff, { as: 'staff', foreignKey: 'department_staff_id', onDelete: 'RESTRICT' });
      this.belongsTo(m.SuperAdmin, { as: 'superAdmin', foreignKey: 'super_admin_id', onDelete: 'RESTRICT' });
    }
  }
  F05MutationAudit.init({
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    department_staff_id: { type: DataTypes.UUID, allowNull: true },
    super_admin_id: { type: DataTypes.UUID, allowNull: true },
    action: { type: DataTypes.TEXT, allowNull: false },
    target_type: { type: DataTypes.TEXT, allowNull: false },
    target_id: { type: DataTypes.UUID, allowNull: false },
    resource_name: { type: DataTypes.TEXT, allowNull: false },
    before_snapshot: { type: DataTypes.JSONB, allowNull: false },
    after_snapshot: { type: DataTypes.JSONB, allowNull: false },
    reason: { type: DataTypes.TEXT, allowNull: false },
    request_id: { type: DataTypes.UUID, allowNull: false },
    createdAt: { type: DataTypes.DATE, field: 'created_at', allowNull: false, defaultValue: literal('now()') },
  }, { sequelize, modelName: 'F05MutationAudit', tableName: 'f05_mutation_audits', underscored: true, timestamps: true, updatedAt: false,
    validate: { genuineActor() { if (Boolean(this.department_staff_id) === Boolean(this.super_admin_id)) throw Error('Exactly one F05 actor is required'); } } });
  return F05MutationAudit;
};
