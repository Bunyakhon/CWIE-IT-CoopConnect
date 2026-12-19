const { DataTypes } = require('sequelize');

module.exports = sequelize => sequelize.define('CoopTopicExamAttempt', {
  id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
  exam_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'coop_topic_exams', key: 'id' }, onDelete: 'RESTRICT' },
  project_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'coop_projects', key: 'id' }, onDelete: 'RESTRICT' },
  attempt_no: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1 } },
  topic_revision: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1 } },
  topic: { type: DataTypes.STRING(500), allowNull: false, validate: { notEmpty: true } },
  schedule_version: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1 } },
  status: { type: DataTypes.ENUM('scheduled', 'rescheduled', 'cancelled', 'completed'), allowNull: false },
  schedule_snapshot: { type: DataTypes.JSONB, allowNull: false },
  created_by: { type: DataTypes.STRING(100), allowNull: false },
  updated_by: { type: DataTypes.STRING(100), allowNull: false },
}, { tableName: 'coop_topic_exam_attempts', underscored: true, timestamps: true,
  indexes: [{ unique: true, fields: ['exam_id', 'attempt_no'] }, { fields: ['project_id'] }] });
