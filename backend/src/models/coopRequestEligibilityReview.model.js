const { DataTypes, Model, literal } = require('sequelize');
module.exports = sequelize => {
  // Independent C04 business history; existing request reviews only describe S05 transitions.
  class CoopRequestEligibilityReview extends Model {
    static associate(m) {
      this.belongsTo(m.CoopRequest, { foreignKey: 'coop_request_id', as: 'request', onDelete: 'RESTRICT', onUpdate: 'RESTRICT' });
      this.belongsTo(m.DepartmentStaff, { foreignKey: 'department_staff_id', as: 'staff', onDelete: 'RESTRICT', onUpdate: 'RESTRICT' });
    }
  }
  CoopRequestEligibilityReview.init({
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    coop_request_id: { type: DataTypes.UUID, allowNull: false },
    department_staff_id: { type: DataTypes.UUID, allowNull: false },
    revision: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1 } },
    academic_revision: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 0 } },
    criteria_revision: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1 } },
    decision: { type: DataTypes.STRING(16), allowNull: false, validate: { isIn: [['verify', 'return']] } },
    reason: { type: DataTypes.STRING(2000), allowNull: false, validate: { notEmpty: true } },
    operation_id: { type: DataTypes.UUID, allowNull: false },
    createdAt: { type: DataTypes.DATE, field: 'created_at', allowNull: false, defaultValue: literal('now()') },
  }, { sequelize, modelName: 'CoopRequestEligibilityReview', tableName: 'coop_request_eligibility_reviews', underscored: true,
    timestamps: true, updatedAt: false, indexes: [
      { name: 'c04_review_revision_unique', fields: ['coop_request_id', 'revision'], unique: true },
      { name: 'c04_review_operation_unique', fields: ['coop_request_id', 'operation_id'], unique: true },
      { name: 'c04_review_academic_unique', fields: ['coop_request_id', 'academic_revision', 'criteria_revision'], unique: true },
    ] });
  return CoopRequestEligibilityReview;
};
