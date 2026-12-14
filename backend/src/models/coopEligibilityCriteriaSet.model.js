const { DataTypes, Model } = require('sequelize');
module.exports = sequelize => {
  class CoopEligibilityCriteriaSet extends Model {
    static associate(m) {
      this.belongsTo(m.CoopPrerequisiteCatalogProgram, { foreignKey: 'program', as: 'catalogProgram', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
      this.hasMany(m.CoopPrerequisiteCatalogCourse, { foreignKey: 'criteria_set_id', as: 'courses', onDelete: 'RESTRICT' });
    }
  }
  CoopEligibilityCriteriaSet.init({
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    program: { type: DataTypes.STRING(3), allowNull: false, validate: { isIn: [['IT', 'INE']] } },
    academic_year: { type: DataTypes.INTEGER, allowNull: false, validate: { isInt: true, min: 1, max: 9999 } },
    gpax_threshold: { type: DataTypes.DECIMAL(3, 2), allowNull: false, defaultValue: 2.50, validate: { min: 0, max: 4,
      precision(value) { if (require('../services/coopAcademic.rules').hundredths(value) === null) throw Error('GPAX ต้องเป็น 0.00–4.00 ทศนิยมไม่เกิน 2 ตำแหน่ง'); } } },
    gpax_operator: { type: DataTypes.STRING(2), allowNull: false, defaultValue: 'gt', validate: { isIn: [['gt']] } },
    is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // Compatibility column for existing snapshot/read contracts; no archive state.
    archived_at: { type: DataTypes.DATE, allowNull: true, validate: {
      inactiveOnly(value) { if (value != null) throw Error('ชุดเกณฑ์รองรับเฉพาะเปิดใช้งานหรือปิดใช้งาน'); },
    } },
    revision: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1, validate: { min: 1 } },
  }, { sequelize, modelName: 'CoopEligibilityCriteriaSet', tableName: 'coop_eligibility_criteria_sets', underscored: true, timestamps: true,
    indexes: [{ name: 'coop_criteria_active_year_program', unique: true, fields: ['academic_year', 'program'], where: { is_active: true } },
      { name: 'coop_criteria_id_program', unique: true, fields: ['id', 'program'] }] });
  return CoopEligibilityCriteriaSet;
};
