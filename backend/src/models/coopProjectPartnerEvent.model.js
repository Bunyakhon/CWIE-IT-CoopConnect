const { DataTypes: D } = require('sequelize');

module.exports = sequelize => sequelize.define('CoopProjectPartnerEvent', {
  id: { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 },
  invitation_id: { type: D.UUID, allowNull: false, references: { model: 'coop_project_partner_invitations', key: 'id' }, onDelete: 'RESTRICT' },
  actor_id: { type: D.UUID, allowNull: false, references: { model: 'students', key: 'id' }, onDelete: 'RESTRICT' },
  actor_role: { type: D.TEXT, allowNull: false }, action: { type: D.TEXT, allowNull: false },
  invitation_version: { type: D.INTEGER, allowNull: false },
  evidence: { type: D.JSONB, allowNull: false },
}, { tableName: 'coop_project_partner_events', underscored: true, updatedAt: false, indexes: [
  { name: 'partner_event_invitation_version', unique: true, fields: ['invitation_id', 'invitation_version'] },
] });