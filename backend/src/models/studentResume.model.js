const { DataTypes, Model, literal } = require('sequelize');
module.exports = sequelize => {
  class StudentResume extends Model {
    static associate(m) {
      this.belongsTo(m.Student, { foreignKey: 'student_id', as: 'student', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
      m.Student.hasMany(this, { foreignKey: 'student_id', as: 'resumes', onDelete: 'CASCADE', onUpdate: 'CASCADE' });
      this.belongsTo(m.StudentFile, { foreignKey: 'selected_file_id', as: 'selectedFile', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
    }
  }
  StudentResume.init({
    id: { type: DataTypes.UUID, defaultValue: literal('gen_random_uuid()'), primaryKey: true },
    student_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'students', key: 'id' } },
    resume_name: { type: DataTypes.STRING(120), allowNull: false },
    template_key: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'classic' },
    template_version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    language: { type: DataTypes.STRING(2), allowNull: false, defaultValue: 'th' },
    resume_data: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    is_matching: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    selected_data: { type: DataTypes.JSONB, allowNull: true },
    selected_version: { type: DataTypes.INTEGER, allowNull: true },
    selected_file_id: { type: DataTypes.UUID, allowNull: true, references: { model: 'student_files', key: 'id' } },
    selected_storage_path: { type: DataTypes.STRING, allowNull: true },
    selected_at: { type: DataTypes.DATE, allowNull: true },
    createdAt: { type: DataTypes.DATE, field: 'created_at', allowNull: false, defaultValue: literal('now()') },
    updatedAt: { type: DataTypes.DATE, field: 'updated_at', allowNull: false, defaultValue: literal('now()') },
  }, { sequelize, modelName: 'StudentResume', tableName: 'student_resumes', underscored: true, timestamps: true,
    indexes: [{ name: 'student_resumes_owner_updated', fields: ['student_id', 'updated_at', 'id'] },
      { name: 'student_resumes_one_matching', unique: true, fields: ['student_id'], where: literal('is_matching') },
      { name: 'student_resumes_selected_file', fields:['selected_file_id'] }],
  });
  return StudentResume;
};
