const { DataTypes } = require('sequelize');

module.exports = sequelize => {
  const member = sequelize.define('CoopFinalExamCommitteeMember', {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    exam_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'coop_final_exams', key: 'id' }, onDelete: 'RESTRICT' },
    teacher_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'teachers', key: 'id' }, onDelete: 'RESTRICT' },
    role: { type: DataTypes.ENUM('chair', 'member', 'advisor'), allowNull: false },
    display_order: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 0 } },
  }, { tableName: 'coop_final_exam_committee_members', underscored: true, timestamps: true,
    indexes: [{ unique: true, fields: ['exam_id', 'teacher_id'] }, { fields: ['teacher_id'] }] });
  member.associate = models => {
    member.belongsTo(models.CoopFinalExam, { foreignKey: 'exam_id', as: 'exam', onDelete: 'RESTRICT' });
    member.belongsTo(models.Teacher, { foreignKey: 'teacher_id', as: 'teacher', onDelete: 'RESTRICT' });
  };
  return member;
};
