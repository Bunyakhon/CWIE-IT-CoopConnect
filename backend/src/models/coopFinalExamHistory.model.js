const { DataTypes } = require('sequelize');

module.exports = sequelize => sequelize.define('CoopFinalExamHistory', {
  id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
  exam_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'coop_final_exams', key: 'id' }, onDelete: 'RESTRICT' },
  version: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1 } },
  actor: { type: DataTypes.STRING(100), allowNull: false },
  snapshot: { type: DataTypes.JSONB, allowNull: false },
}, { tableName: 'coop_final_exam_history', underscored: true, timestamps: true, updatedAt: false,
  indexes: [{ unique: true, fields: ['exam_id', 'version'] }] });
