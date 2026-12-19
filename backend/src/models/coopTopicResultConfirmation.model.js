const { DataTypes } = require('sequelize');

module.exports = sequelize => sequelize.define('CoopTopicResultConfirmation', {
  id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
  result_revision_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'coop_topic_result_revisions', key: 'id' }, onDelete: 'RESTRICT' },
  teacher_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'teachers', key: 'id' }, onDelete: 'RESTRICT' },
  decision: { type: DataTypes.ENUM('PASS', 'FAIL'), allowNull: false },
}, { tableName: 'coop_topic_result_confirmations', underscored: true, timestamps: true, updatedAt: false,
  indexes: [{ unique: true, fields: ['result_revision_id', 'teacher_id'] }, { fields: ['teacher_id'] }] });
