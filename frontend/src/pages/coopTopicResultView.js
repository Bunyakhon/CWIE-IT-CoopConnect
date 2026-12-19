import { date, node } from './coopTopicExamView.js';
import { showConfirmModal } from '../ui/feedback.js';

const reasons = {
  NO_RESULT: 'ยังไม่มีผลสอบที่ยืนยันแล้ว', PROJECT_NOT_CURRENT: 'ยังไม่มีโครงการปัจจุบันให้ตรวจผล',
  PENDING_RESULT: 'รอกรรมการยืนยันผล', PENDING_REVISION: 'รอกรรมการยืนยันผล Revision ใหม่',
  PASSED: 'สอบหัวข้อผ่านแล้ว', FAILED: 'สอบหัวข้อไม่ผ่าน', TOPIC_INVALIDATED: 'ผลเดิมไม่มีผลกับหัวข้อปัจจุบัน',
  ATTEMPT_CANCELLED: 'รอบสอบนี้ถูกยกเลิก', ATTEMPT_NOT_CURRENT: 'ไม่สามารถยืนยันรอบสอบปัจจุบันได้',
  COMMITTEE_EVIDENCE_INVALID: 'หลักฐานรายชื่อกรรมการไม่ครบหรือไม่ถูกต้อง', SCHEMA_NOT_READY: 'ระบบผลสอบ CO-09 ยังไม่พร้อมใช้งาน',
  BEFORE_EXAM_START: 'ยังไม่ถึงเวลาเริ่มสอบตามเวลาของระบบ', LEGACY_RESULT_UNVERIFIED: 'ยังยืนยันความต่อเนื่องของตารางสอบเดิมกับหัวข้อปัจจุบันไม่ได้',
};
const states = { PASSED: 'ผ่าน', FAILED: 'ไม่ผ่าน', PENDING: 'รอยืนยัน' };
const decisions = { PASS: 'ผ่าน', FAIL: 'ไม่ผ่าน' };

export function createTopicResultView(document, { load, onRetake, onConfirmResult, onOpenRevision, onLoaded, canMutate = () => true, parentModal, confirm = showConfirmModal }) {
  const el = (tag, text) => node(document, tag, text);
  const panel = el('details'), summary = el('summary', 'ผลสอบหัวข้อโครงการ CO-09');
  const body = el('div'), status = el('p'), refresh = el('button', 'โหลดผลสอบล่าสุด');
  refresh.type = 'button'; status.setAttribute('role', 'status');
  panel.append(summary, status, body, refresh);
  let pending = false, dialogOpen = false, revisionDraft = '';

  function mutation(button, result, decision) {
    if (pending || dialogOpen || !canMutate()) return;
    const isRevision = !decision;
    let reloadAfterClose = false, stale = false;
    dialogOpen = true;
    confirm({ parentModal, returnFocus: button,
      title: isRevision ? 'เปิด Revision ผลสอบใหม่' : `ยืนยันผลสอบ: ${decisions[decision]}`,
      message: isRevision ? 'ผลเดิมจะยังอยู่ในประวัติ แต่ใช้ตรวจสิทธิ์ไม่ได้จนกว่ากรรมการทุกคนจะยืนยันใน Revision ใหม่' : 'บันทึกผลของคุณใน Revision ปัจจุบันและแก้ทับไม่ได้',
      confirmLabel: isRevision ? 'เปิด Revision ใหม่' : 'ยืนยันผลสอบ',
      reasonLabel: isRevision ? 'เหตุผลที่เปิด Revision ใหม่' : '', initialReason: isRevision ? revisionDraft : '',
      onConfirm: async reason => {
        if (stale || !panel.isConnected || !canMutate()) throw Error('กรุณาปิดกล่องและโหลดผลสอบล่าสุดก่อนดำเนินการ');
        if (isRevision) revisionDraft = reason;
        try {
          if (isRevision) { await onOpenRevision(result, reason); revisionDraft = ''; }
          else await onConfirmResult(result, decision);
          reloadAfterClose = true;
        } catch (error) {
          stale = error.status === 409 || error.status === 401 || error.status === 403 || error.status === 404 || !error.status || error.status >= 500;
          reloadAfterClose = stale;
          throw error;
        }
      },
      onClose: () => { dialogOpen = false; if (reloadAfterClose && panel.isConnected) reload(); },
    });
  }

  function render(payload) {
    const result = payload.result;
    status.textContent = reasons[payload.reason] || 'ไม่สามารถยืนยันสถานะผลสอบได้';
    body.append(el('p', payload.eligible ? 'ผ่านเงื่อนไขผล CO-09 สำหรับสอบจบ' : 'ยังไม่ผ่านเงื่อนไขผล CO-09 สำหรับสอบจบ'));
    if (result) {
      body.append(el('p', `รอบสอบ ${result.attempt_no} · Revision ผลสอบ ${result.result_revision ?? 'ยังไม่เปิด'}`));
      if (result.required) body.append(el('p', `กรรมการยืนยัน ${result.confirmed}/${result.required} คน`));
      if (result.committee_locked) body.append(el('p', 'ล็อกรายชื่อกรรมการแล้ว'));
      if (Object.hasOwn(result, 'own_decision')) {
        const own = decisions[result.own_decision] || 'ยังไม่ยืนยัน';
        body.append(el('p', `ผลที่คุณยืนยัน: ${own}${result.own_confirmed_at ? ` · ${date(result.own_confirmed_at)}` : ''}`));
        if (onConfirmResult && result.can_confirm) for (const [decision, label] of Object.entries(decisions)) {
          const button = el('button', `ยืนยัน${label}`);
          button.type = 'button'; button.addEventListener('click', () => mutation(button, result, decision)); body.append(button);
        }
      }
      if (onRetake && (result.can_retake || result.can_new_topic)) {
        const kind = result.can_retake ? 'retake' : 'new-topic';
        const button = el('button', kind === 'retake' ? 'จัดสอบใหม่หลังไม่ผ่าน' : 'จัดสอบสำหรับหัวข้อใหม่');
        if (kind === 'new-topic') body.append(el('p', `หัวข้อปัจจุบัน: ${result.current_topic}`));
        button.type = 'button'; button.addEventListener('click', () => onRetake(result, kind)); body.append(button);
      }
      if (onOpenRevision && result.can_open_revision) {
        const button = el('button', 'เปิด Revision ผลสอบใหม่');
        button.type = 'button'; button.addEventListener('click', () => mutation(button, result)); body.append(button);
      }
    }
    if (payload.history?.length) {
      const list = el('ol');
      for (const attempt of payload.history) {
        const entry = el('li', `รอบสอบ ${attempt.attempt_no} · ${attempt.topic}`);
        if (attempt.invalidation_reason) entry.append(el('p', reasons[attempt.invalidation_reason]));
        for (const revision of attempt.revisions) {
          entry.append(el('p', `Revision ${revision.revision} · ${states[revision.status]} · ยืนยัน ${revision.confirmed}/${revision.required} · ${date(revision.created_at)}${revision.actor ? ` · ${revision.actor}` : ''}${revision.reason ? ` · ${revision.reason}` : ''}`));
          if (Object.hasOwn(revision, 'own_decision')) entry.append(el('p', `ผลที่คุณยืนยัน: ${decisions[revision.own_decision] || 'ยังไม่ยืนยัน'}`));
        }
        list.append(entry);
      }
      body.append(el('h4', 'ประวัติรอบสอบและผลสอบ'), list);
    }
  }

  async function reload() {
    if (pending || dialogOpen) return;
    pending = refresh.disabled = true;
    status.setAttribute('role', 'status'); status.textContent = 'กำลังโหลดผลสอบ CO-09…';
    body.replaceChildren(); body.setAttribute('aria-busy', 'true');
    try {
      const reply = await load();
      if (!panel.isConnected) return;
      if (reply?.success !== true || !reply.data?.reason) throw Error('Invalid CO-09 result response');
      render(reply.data);
      onLoaded?.(reply.data.result);
    } catch (error) {
      if (!panel.isConnected) return;
      status.setAttribute('role', 'alert');
      status.textContent = [401, 403, 404].includes(error.status) ? 'ไม่มีสิทธิ์อ่านผลสอบหรือรายการสอบเปลี่ยนแล้ว' : 'โหลดผลสอบไม่สำเร็จ กรุณาลองใหม่';
    } finally {
      pending = refresh.disabled = false; body.setAttribute('aria-busy', 'false');
    }
  }

  panel.addEventListener('toggle', () => { if (panel.open) reload(); });
  refresh.addEventListener('click', reload);
  return panel;
}
