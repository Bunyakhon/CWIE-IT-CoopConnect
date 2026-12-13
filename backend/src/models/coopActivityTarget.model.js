const { DataTypes } = require('sequelize');
module.exports = sequelize => {
  const model = sequelize.define('CoopActivityTarget', {
    activity_id: { type: DataTypes.UUID, primaryKey: true },
    group_id: { type: DataTypes.UUID, primaryKey: true },
    academic_year: { type: DataTypes.INTEGER, allowNull: false },
  }, { tableName: 'coop_activity_targets', timestamps: false, indexes: [
    { name: 'coop_activity_targets_group_year', fields: ['group_id','academic_year'] },
  ] });
  model.associate = m => {
    model.belongsTo(m.CoopActivity, { foreignKey: 'activity_id', as: 'activity', constraints: false });
    model.belongsTo(m.CoopActivityGroup, { foreignKey: 'group_id', as: 'group', constraints: false });
  };
  return model;
};
