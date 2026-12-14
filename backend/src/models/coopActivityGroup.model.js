const { DataTypes } = require('sequelize');
module.exports = sequelize => {
  const model = sequelize.define('CoopActivityGroup', {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    academic_year: { type: DataTypes.INTEGER, allowNull: false },
    cohort_year: { type: DataTypes.INTEGER, allowNull: false },
    year_level: { type: DataTypes.INTEGER, allowNull: false },
    display_name: { type: DataTypes.STRING(200), allowNull: false },
    display_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    header_tone: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'neutral' },
  }, { tableName: 'coop_activity_groups', timestamps: false, indexes: [
    { name: 'coop_activity_groups_cohort_level', unique: true, fields: ['academic_year','cohort_year','year_level'] },
    { name: 'coop_activity_groups_name', unique: true, fields: ['academic_year','display_name'] },
  ] });
  model.associate = m => {
    model.hasMany(m.CoopActivityTarget, { foreignKey: 'group_id', as: 'targets', constraints: false });
    model.hasMany(m.CoopActivityGroupHistory, { foreignKey: 'group_id', as: 'history', constraints: false }); // Retain evidence after group deletion.
  };
  return model;
};
