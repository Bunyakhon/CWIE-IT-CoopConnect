const { DataTypes, Model } = require("sequelize");

module.exports = sequelize => {
  class CoopProjectAdvisorRequest extends Model {
    static associate(models) {
      this.belongsTo(models.CoopAcademicPeriod, { foreignKey: 'academic_period_id', as: 'academicPeriod', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
      this.belongsTo(models.Student, { foreignKey: "student_id", as: "student", onDelete: "CASCADE", onUpdate: "CASCADE" });
      this.belongsTo(models.Teacher, { foreignKey: "requested_advisor_teacher_id", as: "requestedTeacher", onDelete: "RESTRICT", onUpdate: "CASCADE" });
    }
  }
  CoopProjectAdvisorRequest.init({
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    student_id: { type: DataTypes.UUID, allowNull: false },
    academic_period_id: { type: DataTypes.UUID, allowNull: true },
    requested_advisor_teacher_id: { type: DataTypes.UUID, allowNull: false },
    assignment_type: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'project_advisor' },
    program: { type: DataTypes.STRING(3), allowNull: true, references: { model: 'coop_prerequisite_catalog_programs', key: 'program' }, onDelete: 'RESTRICT', onUpdate: 'CASCADE' },
    version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    origin: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'legacy' },
    ...Object.fromEntries(Object.entries({ actor_student_id: 'students', actor_teacher_id: 'teachers', actor_admin_id: 'super_admins', confirmed_by_teacher_id: 'teachers', confirmed_by_admin_id: 'super_admins', student_confirmed_by_admin_id: 'super_admins' }).map(([key, table]) => [key, { type: DataTypes.UUID, allowNull: true, references: { model: table, key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'CASCADE' }])),
    student_confirmed_at: { type: DataTypes.DATE, allowNull: true },
    cancelled_at: { type: DataTypes.DATE, allowNull: true },
    cancellation_reason: { type: DataTypes.STRING(2000), allowNull: true },
    supersedes_request_id: { type: DataTypes.UUID, allowNull: true, references: { model: 'coop_project_advisor_requests', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'CASCADE' },
    replacement_teacher_id: { type: DataTypes.UUID, allowNull: true, references: { model: 'teachers', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'CASCADE' },
    status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "pending", validate: { isIn: [["pending", "confirmed", "rejected", "superseded", "cancelled"]] } },
    requested_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    confirmed_at: { type: DataTypes.DATE, allowNull: true },
    rejected_at: { type: DataTypes.DATE, allowNull: true },
    superseded_at: { type: DataTypes.DATE, allowNull: true },
    rejection_reason: { type: DataTypes.STRING(2000), allowNull: true },
  }, { sequelize, modelName: "CoopProjectAdvisorRequest", tableName: "coop_project_advisor_requests", underscored: true, timestamps: true });
  return CoopProjectAdvisorRequest;
};
