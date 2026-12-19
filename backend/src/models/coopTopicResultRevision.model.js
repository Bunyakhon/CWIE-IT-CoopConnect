const { DataTypes } = require('sequelize');

module.exports = sequelize => sequelize.define('CoopTopicResultRevision', {
  id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
  attempt_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'coop_topic_exam_attempts', key: 'id' }, onDelete: 'RESTRICT' },
  revision: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1 } },
  previous_revision_id: { type: DataTypes.UUID, allowNull: true, references: { model: 'coop_topic_result_revisions', key: 'id' }, onDelete: 'RESTRICT' },
  committee_snapshot: { type: DataTypes.JSONB, allowNull: false },
  created_by: { type: DataTypes.STRING(100), allowNull: false },
  reason: { type: DataTypes.STRING(2000), allowNull: false, defaultValue: '' },
}, { tableName: 'coop_topic_result_revisions', underscored: true, timestamps: true, updatedAt: false,
  indexes: [{ unique: true, fields: ['attempt_id', 'revision'] }] });
