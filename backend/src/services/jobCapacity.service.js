const { Op, fn, col } = require('sequelize');

// Reservations are the existing requests, never a separately maintained counter.
const RELEASED = ['rejected', 'cancelled'];
function capacity(quota, reserved) {
  const total = Number(quota), used = Number(reserved);
  const remaining = Math.max(0, total - used);
  return { total, reserved: used, remaining, overbooked: used > total, availability: remaining === 0 ? 'full' : remaining === 1 ? 'last_place' : 'available' };
}
async function attachCapacity(m, rows, transaction) {
  if (!rows.length) return [];
  const plain = rows.map(row => typeof row.get === 'function' ? row.get({ plain: true }) : row);
  const counts = await m.CoopRequest.findAll({ attributes: ['job_posting_id', [fn('COUNT', col('id')), 'reserved']],
    where: { job_posting_id: { [Op.in]: plain.map(row => row.id) }, status: { [Op.notIn]: RELEASED } },
    group: ['job_posting_id'], raw: true, transaction });
  const byId = new Map(counts.map(row => [row.job_posting_id, Number(row.reserved)]));
  return plain.map(row => ({ ...row, capacity: capacity(row.quota, byId.get(row.id) || 0) }));
}
async function checkCapacity(m, job, transaction, nextQuota) {
  // Caller holds JobPosting FOR UPDATE, before Student -> Request locks.
  const [view] = await attachCapacity(m, [job], transaction);
  const full = nextQuota === undefined ? view.capacity.remaining === 0 : nextQuota !== Number(job.quota) && nextQuota < view.capacity.reserved;
  if (full) throw Object.assign(new Error(nextQuota === undefined ? 'ตำแหน่งนี้เต็มแล้ว กรุณาเลือกตำแหน่งอื่น' : 'จำนวนรับต้องไม่น้อยกว่าจำนวนคำร้องที่ใช้โควตาอยู่'),
    { status: 409, code: 'JOB_CAPACITY_CONFLICT', capacity: view.capacity });
  return view.capacity;
}
async function lockRequestJob(m, reference, transaction) {
  if (reference?.job_posting_id) await m.JobPosting.findByPk(reference.job_posting_id, { transaction, lock: transaction.LOCK.UPDATE });
}
module.exports = { RELEASED, capacity, attachCapacity, checkCapacity, lockRequestJob };
