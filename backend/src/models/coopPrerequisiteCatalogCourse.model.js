const { DataTypes, Model } = require('sequelize');
const { MINIMUM_GRADE_OPTIONS } = require('../services/coopPrerequisites');
module.exports = sequelize => {
  class CoopPrerequisiteCatalogCourse extends Model {
    static associate(models) {
      this.belongsTo(models.CoopEligibilityCriteriaSet, { foreignKey: 'criteria_set_id', as: 'criteriaSet', onDelete: 'RESTRICT' });
      this.belongsTo(models.CoopPrerequisiteCatalogProgram, { foreignKey: 'program', as: 'catalogProgram', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
      this.belongsTo(models.DepartmentStaff, { foreignKey: 'updated_by', as: 'editor', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
    }
  }
  CoopPrerequisiteCatalogCourse.init({
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    program: { type: DataTypes.STRING(3), allowNull: false, validate: { isIn: [['IT', 'INE']] } },
    criteria_set_id: { type: DataTypes.UUID, allowNull: true },
    minimum_grade: { type: DataTypes.STRING(2), allowNull: true, validate: { isIn: [MINIMUM_GRADE_OPTIONS] } },
    // Retained for compatibility; the current contract requires NULL.
    archived_at: { type: DataTypes.DATE, allowNull: true, validate: {
      inactiveOnly(value) { if (value != null) throw Error('รายวิชารองรับเฉพาะเปิดใช้งานหรือปิดใช้งาน'); },
    } },
    course_code: { type: DataTypes.STRING(9), allowNull: false, validate: { is: /^[0-9]{9}$/ } },
    course_name: { type: DataTypes.STRING(255), allowNull: false, validate: { notEmpty: true } },
    english_name: { type: DataTypes.STRING(255), allowNull: true },
    is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    display_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, validate: { min: 0 } },
    version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1, validate: { min: 1 } },
    updated_by: { type: DataTypes.UUID, allowNull: true },
  }, { sequelize, modelName: 'CoopPrerequisiteCatalogCourse', tableName: 'coop_prerequisite_catalog_courses', underscored: true, timestamps: true,
    validate: { criteriaGradeFloor() {
      // NULL remains reserved for legacy rows; the criteria service supplies C for new courses.
      if (this.criteria_set_id != null ? !MINIMUM_GRADE_OPTIONS.includes(this.minimum_grade) : this.minimum_grade != null)
        throw Error('Criteria courses require a minimum grade of C or above; legacy grades stay unset');
    } },
    indexes: [{ name: 'coop_catalog_program_code_unique', unique: true, fields: ['program', 'course_code'], where: { criteria_set_id: null } },
      { name: 'coop_catalog_set_code_unique', unique: true, fields: ['criteria_set_id', 'course_code'], where: { criteria_set_id: { [require('sequelize').Op.ne]: null } } }] });
  return CoopPrerequisiteCatalogCourse;
};
