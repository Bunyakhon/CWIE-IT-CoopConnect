const { DataTypes: D } = require('sequelize');

module.exports = sequelize => {
  const ref = (model, allowNull = false) => ({ type: D.UUID, allowNull, references: { model, key: 'id' }, onDelete: 'RESTRICT' });
  return sequelize.define('CoopProjectMembership', {
    id: { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 },
    project_id: ref('coop_projects'), student_id: ref('students'),
    source_invite_id: { ...ref('coop_project_partner_invitations', true), unique: true },
    slot: { type: D.INTEGER, allowNull: false }, state: { type: D.TEXT, allowNull: false },
    joined_at: { type: D.DATE, allowNull: false }, ended_at: { type: D.DATE },
  }, { tableName: 'coop_project_memberships', timestamps: false, indexes: [
    { name: 'partner_active_slot', unique: true, fields: ['project_id', 'slot'], where: { state: 'active' } },
    { name: 'partner_active_project_student', unique: true, fields: ['project_id', 'student_id'], where: { state: 'active' } },
    { name: 'partner_active_student', unique: true, fields: ['student_id'], where: { state: 'active' } },
  ] });
};