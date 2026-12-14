const { DataTypes } = require('sequelize');
module.exports = sequelize => {
  const model = sequelize.define('CoopActivity', {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    title: DataTypes.STRING(200), description: DataTypes.TEXT, category: DataTypes.STRING(32),
    starts_at: DataTypes.DATE, ends_at: DataTypes.DATE, timezone: DataTypes.STRING(32),
    location: DataTypes.STRING(500), meeting_url: DataTypes.STRING(1000), internal_notes: DataTypes.TEXT,
    status: DataTypes.STRING(16), published_at: DataTypes.DATE, version: DataTypes.INTEGER,
    created_by: { type: DataTypes.UUID, allowNull: true },
    updated_by: { type: DataTypes.UUID, allowNull: true },
    created_by_admin: { type: DataTypes.UUID, allowNull: true },
    updated_by_admin: { type: DataTypes.UUID, allowNull: true },
    creation_key: DataTypes.UUID, creation_hash: DataTypes.CHAR(64), duplicate_key: DataTypes.CHAR(64),
    academic_year: { type: DataTypes.INTEGER, allowNull: true },
    is_all_day: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    show_on_index: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    schedule_presentation: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
  }, { tableName: 'coop_activities', underscored: true, timestamps: true, indexes: [
    { name: 'coop_activities_annual_lookup', fields: ['academic_year','starts_at','id'] },
  ] });
  model.associate = m => {
    model.belongsTo(m.DepartmentStaff, { foreignKey: 'created_by', as: 'creator', onDelete: 'RESTRICT' });
    model.belongsTo(m.DepartmentStaff, { foreignKey: 'updated_by', as: 'updater', onDelete: 'RESTRICT' });
    model.belongsTo(m.SuperAdmin, { foreignKey: 'created_by_admin', as: 'adminCreator', onDelete: 'RESTRICT', onUpdate: 'NO ACTION' });
    model.belongsTo(m.SuperAdmin, { foreignKey: 'updated_by_admin', as: 'adminUpdater', onDelete: 'RESTRICT', onUpdate: 'NO ACTION' });
    model.hasMany(m.CoopActivityHistory, { foreignKey: 'activity_id', as: 'history', constraints: false }); // Retained UUID/snapshot survives hard delete.
    model.hasMany(m.CoopActivityTarget, { foreignKey: 'activity_id', as: 'targets', constraints: false });
  };
  return model;
};
