const { DataTypes } = require('sequelize');

module.exports = sequelize => sequelize.define('CoopTopicRevision', {
  project_id: { type: DataTypes.UUID, primaryKey: true, references: { model: 'coop_projects', key: 'id' }, onDelete: 'RESTRICT' },
  revision: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1 } },
  topic: { type: DataTypes.STRING(500), allowNull: false, validate: { notEmpty: true } },
}, { tableName: 'coop_topic_revisions', underscored: true, timestamps: true });
