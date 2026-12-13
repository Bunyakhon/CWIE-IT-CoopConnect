const { DataTypes: D, Model, literal } = require('sequelize');
module.exports = sequelize => {
  class CoopAdvisingHistory extends Model {
    static associate(m) {
      this.belongsTo(m.CoopProjectAdvisorRequest, { as: 'request', foreignKey: 'request_id', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
      this.belongsTo(m.CoopChairmanAssignment, { as: 'chairmanAssignment', foreignKey: 'chairman_assignment_id', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
    }
  }
  const fk = table => ({ type: D.UUID, allowNull: true, references: { model: table, key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
  CoopAdvisingHistory.init({
    id: { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 },
    student_id: fk('students'), request_id: fk('coop_project_advisor_requests'), chairman_assignment_id: fk('coop_chairman_assignments'),
    actor_student_id: fk('students'), actor_teacher_id: fk('teachers'), actor_admin_id: fk('super_admins'),
    action: { type: D.STRING(40), allowNull: false }, reason: { type: D.STRING(2000), allowNull: true },
    snapshot: { type: D.JSONB, allowNull: false },
    createdAt: { type: D.DATE, field: 'created_at', allowNull: false, defaultValue: literal('CURRENT_TIMESTAMP') },
  }, { sequelize, modelName: 'CoopAdvisingHistory', tableName: 'coop_advising_history', underscored: true, updatedAt: false,
    indexes: [{ fields: ['student_id', 'created_at', 'id'] }, { fields: ['request_id', 'created_at', 'id'] }, { fields: ['chairman_assignment_id', 'created_at', 'id'] }] });
  return CoopAdvisingHistory;
};
