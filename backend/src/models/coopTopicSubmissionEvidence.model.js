const { DataTypes: D } = require('sequelize');

module.exports = sequelize => {
  const model = sequelize.define('CoopTopicSubmissionEvidence', {
    student_id: { type: D.UUID, primaryKey: true, allowNull: false },
    classification: { type: D.STRING(16), primaryKey: true, allowNull: false },
    source: { type: D.STRING(24), allowNull: false },
    recorded_at: { type: D.DATE, allowNull: false },
    snapshot: { type: D.JSONB, allowNull: false },
  }, { tableName: 'coop_topic_submission_evidence', timestamps: false });
  model.associate = m => model.belongsTo(m.Student, { foreignKey: 'student_id', onDelete: 'RESTRICT', onUpdate: 'RESTRICT' });
  return model;
};
