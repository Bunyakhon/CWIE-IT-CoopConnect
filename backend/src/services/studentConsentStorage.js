const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { STORAGE_ROOT } = require('../config/storage');
const { uuid, WorkflowError } = require('../validators/roleWorkflow.validator');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = () => { throw new WorkflowError('ไฟล์เอกสารไม่พร้อมใช้งาน กรุณาติดต่อผู้ดูแล', 503); };
async function directory(studentId, create = false) {
  uuid(studentId);
  if (create) await fs.mkdir(STORAGE_ROOT, { recursive: true });
  const realRoot = await fs.realpath(STORAGE_ROOT);
  let current = STORAGE_ROOT;
  for (const segment of ['student-documents', studentId, 'IT-FITM-CO-03-1']) {
    current = path.join(current, segment);
    if (create) await fs.mkdir(current, { mode: 0o700 }).catch(e => { if (e.code !== 'EEXIST') throw e; });
    const stat = await fs.lstat(current), relative = path.relative(realRoot, await fs.realpath(current));
    if (!stat.isDirectory() || stat.isSymbolicLink() || !relative || relative.startsWith('..') || path.isAbsolute(relative)) fail();
  }
  return current;
}
function fileName(id) { uuid(id); return id + '.pdf'; }
async function write(studentId, id, bytes) {
  const dir = await directory(studentId, true), name = fileName(id), temp = path.join(dir, id + '.part');
  // UUID file names are server generated. Link publishes a fully fsynced file
  // without overwriting any existing revision; cleanup never touches old files.
  const handle = await fs.open(temp, 'wx', 0o600);
  try {
    await handle.writeFile(bytes); await handle.sync(); await handle.close();
    await fs.link(temp, path.join(dir, name));
  } finally { await handle.close().catch(() => {}); await fs.unlink(temp).catch(() => {}); }
  return `student-documents/${studentId}/IT-FITM-CO-03-1/${name}`;
}
async function read(row) {
  const expected = `student-documents/${row.student_id}/IT-FITM-CO-03-1/${fileName(row.id)}`;
  if (row.storage_path !== expected) fail();
  try {
    const dir = await directory(row.student_id), target = path.join(dir, fileName(row.id)), stat = await fs.lstat(target);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== row.file_size || stat.size > 8 * 1024 * 1024) fail();
    const bytes = await fs.readFile(target);
    if (hash(bytes) !== row.file_sha256 || !bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) fail();
    return bytes;
  } catch (e) { if (e.code === 'ENOENT') fail(); throw e; }
}
async function discardUncommitted(studentId, id) {
  const dir = await directory(studentId); await fs.unlink(path.join(dir, fileName(id)));
}
// Visibility receipts are private, append-only metadata, never PDF mutations.
async function hiddenReceipt(row) {
  uuid(row.id); uuid(row.student_id);
  const dir = await directory(row.student_id), target = path.join(dir, row.id + '.hidden.json');
  try {
    const stat = await fs.lstat(target);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > 2048) fail();
    const receipt = JSON.parse(await fs.readFile(target, 'utf8'));
    if (receipt.version !== 1 || receipt.action !== 'hide_from_student_history' || receipt.document_id !== row.id
      || receipt.student_id !== row.student_id || receipt.actor_student_id !== row.student_id || receipt.revision !== row.revision
      || receipt.file_sha256 !== row.file_sha256 || !Number.isSafeInteger(receipt.latest_revision) || receipt.latest_revision <= row.revision
      || typeof receipt.created_at !== 'string' || !Number.isFinite(Date.parse(receipt.created_at))) fail();
    return receipt;
  } catch (e) { if (e.code === 'ENOENT') return null; fail(); }
}
async function hideRevision(row, latestRevision, createdAt) {
  const previous = await hiddenReceipt(row); if (previous) return previous;
  const receipt = { version: 1, action: 'hide_from_student_history', document_id: row.id, student_id: row.student_id,
    actor_student_id: row.student_id, revision: row.revision, latest_revision: latestRevision, file_sha256: row.file_sha256, created_at: createdAt };
  const dir = await directory(row.student_id), target = path.join(dir, row.id + '.hidden.json'), temp = path.join(dir, row.id + '.hidden-' + randomUUID() + '.part');
  const handle = await fs.open(temp, 'wx', 0o600);
  try {
    await handle.writeFile(JSON.stringify(receipt)); await handle.sync(); await handle.close();
    try { await fs.link(temp, target); }
    catch (e) { if (e.code !== 'EEXIST' || !await hiddenReceipt(row)) throw e; }
  } finally { await handle.close().catch(() => {}); await fs.unlink(temp).catch(() => {}); }
  return hiddenReceipt(row);
}
module.exports = { hash, write, read, discardUncommitted, hiddenReceipt, hideRevision };
