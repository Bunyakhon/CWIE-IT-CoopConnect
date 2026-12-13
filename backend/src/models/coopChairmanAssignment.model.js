const { DataTypes: D, Model, literal } = require('sequelize');
module.exports = sequelize => {
  class CoopChairmanAssignment extends Model {
    static associate(m) {
      this.belongsTo(m.Teacher, { as: 'teacher', foreignKey: 'teacher_id', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
      this.belongsTo(m.CoopAcademicPeriod, { as: 'academicPeriod', foreignKey: 'academic_period_id', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
    }
  }
  const fk = table => ({ type: D.UUID, allowNull: true, references: { model: table, key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
  CoopChairmanAssignment.init({
    id: { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 },
    teacher_id: { ...fk('teachers'), allowNull: false },
    academic_period_id: { ...fk('coop_academic_periods'), allowNull: false },
    department: { type: D.STRING(255), allowNull: false },
    program: { type: D.STRING(3), allowNull: false, references: { model: 'coop_prerequisite_catalog_programs', key: 'program' }, onDelete: 'RESTRICT', onUpdate: 'CASCADE' },
    status: { type: D.STRING(16), allowNull: false, defaultValue: 'active' },
    version: { type: D.INTEGER, allowNull: false, defaultValue: 1 },
    assigned_by_teacher_id: fk('teachers'), assigned_by_admin_id: fk('super_admins'),
    cancelled_at: { type: D.DATE, allowNull: true }, cancellation_reason: { type: D.STRING(2000), allowNull: true },
    createdAt: { type: D.DATE, field: 'created_at', allowNull: false, defaultValue: literal('CURRENT_TIMESTAMP') },
    updatedAt: { type: D.DATE, field: 'updated_at', allowNull: false, defaultValue: literal('CURRENT_TIMESTAMP') },
  }, { sequelize, modelName: 'CoopChairmanAssignment', tableName: 'coop_chairman_assignments', underscored: true,
    indexes: [{ name: 'coop_chairman_one_active_scope', unique: true, fields: ['department', 'program', 'academic_period_id'], where: { status: 'active' } }, { fields: ['teacher_id', 'status'] }] });
  return CoopChairmanAssignment;
};
