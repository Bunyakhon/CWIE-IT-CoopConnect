const { DataTypes: D } = require('sequelize');

module.exports = sequelize => {
  const ref = model => ({ type: D.UUID, allowNull: false, references: { model, key: 'id' }, onDelete: 'RESTRICT' });
  return sequelize.define('CoopProjectPartnerInvitation', {
    id: { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 },
    project_id: ref('coop_projects'), inviter_id: ref('students'), invitee_id: ref('students'),
    company_id: ref('companies'), inviter_request_id: ref('coop_requests'), invitee_request_id: ref('coop_requests'),
    pair_low: { type: D.UUID, allowNull: false }, pair_high: { type: D.UUID, allowNull: false },
    status: { type: D.TEXT, allowNull: false }, version: { type: D.INTEGER, allowNull: false },
  }, { tableName: 'coop_project_partner_invitations', underscored: true, indexes: [
    { name: 'partner_pending_project_invitee', unique: true, fields: ['project_id', 'invitee_id'], where: { status: 'pending' } },
    { name: 'partner_pending_unordered_pair', unique: true, fields: ['pair_low', 'pair_high'], where: { status: 'pending' } },
    { name: 'partner_incoming', fields: ['invitee_id', 'created_at', 'id'] },
    { name: 'partner_outgoing', fields: ['inviter_id', 'created_at', 'id'] },
  ] });
};