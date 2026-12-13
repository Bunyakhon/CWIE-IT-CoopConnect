const { DataTypes, Model } = require('sequelize');
module.exports = sequelize => {
  class StudentConsentDocument extends Model {
    static associate(m) {
      this.belongsTo(m.Student, { foreignKey: 'student_id', as: 'student', onDelete: 'RESTRICT', onUpdate: 'RESTRICT' });
      this.belongsTo(m.Student, { foreignKey: 'actor_student_id', as: 'actor', onDelete: 'RESTRICT', onUpdate: 'RESTRICT' });
      this.belongsTo(m.StudentConsentDocument, { foreignKey: 'source_document_id', as: 'source', onDelete: 'RESTRICT', onUpdate: 'RESTRICT' });
    }
  }
  StudentConsentDocument.init({
    id: { type: DataTypes.UUID, primaryKey: true },
    student_id: { type: DataTypes.UUID, allowNull: false },
    document_code: { type: DataTypes.STRING(32), allowNull: false },
    template_version: { type: DataTypes.STRING(20), allowNull: false },
    template_sha256: { type: DataTypes.STRING(64), allowNull: false },
    fields: { type: DataTypes.JSONB, allowNull: false },
    font_sizes: { type: DataTypes.JSONB, allowNull: false },
    status: { type: DataTypes.STRING(16), allowNull: false, validate: { isIn: [['filled', 'signed']] } },
    storage_path: { type: DataTypes.STRING(255), allowNull: false, unique: true },
    file_sha256: { type: DataTypes.STRING(64), allowNull: false },
    file_size: { type: DataTypes.INTEGER, allowNull: false },
    revision: { type: DataTypes.INTEGER, allowNull: false },
    source_document_id: { type: DataTypes.UUID, allowNull: true },
    signed_at: { type: DataTypes.DATE, allowNull: true },
    signer_evidence: { type: DataTypes.JSONB, allowNull: true },
    actor_student_id: { type: DataTypes.UUID, allowNull: false },
    operation_id: { type: DataTypes.UUID, allowNull: false },
    command_sha256: { type: DataTypes.STRING(64), allowNull: false },
  }, { sequelize, modelName: 'StudentConsentDocument', tableName: 'student_consent_documents',
    underscored: true, timestamps: true, updatedAt: false,
    indexes: [
      { name: 'student_consent_document_revision', unique: true, fields: ['student_id', 'document_code', 'revision'] },
      { name: 'student_consent_document_operation', unique: true, fields: ['student_id', 'operation_id'] },
    ],
  });
  return StudentConsentDocument;
};
