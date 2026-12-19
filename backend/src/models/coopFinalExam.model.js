const { DataTypes } = require('sequelize');

module.exports = sequelize => {
  const reference = model => ({ type: DataTypes.UUID, allowNull: false, references: { model, key: 'id' }, onDelete: 'RESTRICT' });
  const exam = sequelize.define('CoopFinalExam', {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    student_id: { ...reference('students'), unique: true },
    project_id: reference('coop_projects'),
    eligibility_attempt_id: reference('coop_topic_exam_attempts'),
    eligibility_result_revision_id: reference('coop_topic_result_revisions'),
    eligibility_snapshot: { type: DataTypes.JSONB, allowNull: false },
    starts_at: { type: DataTypes.DATE, allowNull: false },
    ends_at: { type: DataTypes.DATE, allowNull: false },
    mode: { type: DataTypes.ENUM('onsite', 'online'), allowNull: false },
    location: { type: DataTypes.STRING(500), allowNull: false, defaultValue: '' },
    location_key: { type: DataTypes.STRING(500), allowNull: false, defaultValue: '' },
    meeting_url: { type: DataTypes.STRING(2000), allowNull: false, defaultValue: '' },
    status: { type: DataTypes.ENUM('scheduled', 'rescheduled', 'cancelled', 'completed'), allowNull: false },
    notes: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
    reason: { type: DataTypes.STRING(2000), allowNull: false, defaultValue: '' },
    version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1, validate: { min: 1 } },
    created_by: { type: DataTypes.STRING(100), allowNull: false },
    updated_by: { type: DataTypes.STRING(100), allowNull: false },
  }, { tableName: 'coop_final_exams', underscored: true, timestamps: true,
    indexes: [{ fields: ['status', 'starts_at', 'ends_at'] }, { fields: ['project_id'] },
      { fields: ['eligibility_attempt_id'] }, { fields: ['eligibility_result_revision_id'] }] });
  exam.associate = models => {
    exam.belongsTo(models.Student, { foreignKey: 'student_id', as: 'student', onDelete: 'RESTRICT' });
    exam.belongsTo(models.CoopProject, { foreignKey: 'project_id', as: 'project', onDelete: 'RESTRICT' });
  };
  return exam;
};
