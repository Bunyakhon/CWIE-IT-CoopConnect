const { DataTypes } = require('sequelize');
module.exports = sequelize => {
  const model = sequelize.define('CoopActivityGroupHistory', {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    group_id: { type: DataTypes.UUID, allowNull: false },
    version: { type: DataTypes.INTEGER, allowNull: false },
    action: { type: DataTypes.STRING(16), allowNull: false },
    staff_id: { type: DataTypes.UUID, allowNull: true },
    admin_id: { type: DataTypes.UUID, allowNull: true },
    actor_name: { type: DataTypes.STRING(255), allowNull: false },
    reason: { type: DataTypes.TEXT, allowNull: false },
    snapshot: { type: DataTypes.JSONB, allowNull: false },
    created_at: { type: DataTypes.DATE, allowNull: false },
  }, { tableName: 'coop_activity_group_history', underscored: true, timestamps: false });
  model.associate = m => {
    model.belongsTo(m.CoopActivityGroup, { foreignKey: 'group_id', as: 'group', constraints: false }); // Original UUID/snapshot is immutable evidence.
    model.belongsTo(m.DepartmentStaff, { foreignKey: 'staff_id', as: 'staff', onDelete: 'RESTRICT', onUpdate: 'NO ACTION' });
    model.belongsTo(m.SuperAdmin, { foreignKey: 'admin_id', as: 'admin', onDelete: 'RESTRICT', onUpdate: 'NO ACTION' });
  };
  return model;
};
