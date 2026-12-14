export const ELIGIBILITY_LABELS = { eligible: 'ผ่านคุณสมบัติครบถ้วน', ineligible: 'ไม่ผ่านเกณฑ์', pending_grades: 'รอผลการเรียน', incomplete: 'ข้อมูลไม่ครบ', configuration_required: 'รอตั้งค่าเกณฑ์รายปี',
  passed: 'ผ่าน', failed: 'ไม่ผ่านเกณฑ์', studying_pending: 'กำลังศึกษา / รอผล', missing_invalid: 'ยังไม่ระบุ / ไม่ถูกต้อง', unreviewed: 'ไม่มีประวัติตรวจเดิม', staff_verified: 'เคยตรวจยืนยัน (ประวัติเดิม)', returned: 'เคยส่งกลับ (ประวัติเดิม)', review_needed: 'ข้อมูลเปลี่ยนจากประวัติเดิม' };
export function renderEligibility(root, evaluation, { courses = true, compact = false } = {}) {
  const doc = root.ownerDocument, node = (tag, text) => { const e = doc.createElement(tag); if (text !== undefined) e.textContent = text; return e; };
  root.replaceChildren(); root.classList.add('coop-academic-summary'); root.setAttribute('aria-live', 'polite');
  root.dataset.status = evaluation?.status || 'loading';
  if (!evaluation) { root.append(node('p', 'กำลังประเมินคุณสมบัติ...')); return; }
  const submissionText = { eligible: 'ผ่านคุณสมบัติครบถ้วน · สามารถยื่นคำร้องได้', pending_grades: 'สามารถยื่นคำร้องได้ · มีรายวิชารอผลการเรียน',
    ineligible: 'ยังไม่สามารถยื่นคำร้องได้', incomplete: 'กรุณาระบุผลการเรียนหรือสถานะรายวิชาให้ครบ', configuration_required: 'ยังไม่พร้อมรับคำร้อง' };
  root.append(node('strong', evaluation.preliminary ? `ผลตรวจคุณสมบัติเบื้องต้น: ${ELIGIBILITY_LABELS[evaluation.status] || 'ยังประเมินไม่ได้'}` : compact ? submissionText[evaluation.status] || 'ยังประเมินคุณสมบัติไม่ได้' : `ผลการตรวจสอบคุณสมบัติ: ${ELIGIBILITY_LABELS[evaluation.status] || 'ยังประเมินไม่ได้'}`));
  if(evaluation.submission_message)root.append(node('p',evaluation.submission_message));
  const ref = evaluation.criteria;
  if (ref && !compact) root.append(node('p', `${ref.program} · ปี ${ref.academic_year} · เกณฑ์ ณ วันยื่นคำร้อง`));
  if (evaluation.gpax && !compact) root.append(node('p', `GPAX ${evaluation.gpax.actual ?? 'ยังไม่ระบุ'} · ต้องมากกว่า ${evaluation.gpax.threshold} · ${ELIGIBILITY_LABELS[evaluation.gpax.status]}`));
  const count = evaluation.counts, total = evaluation.courses?.length || 0;
  if (count && total && !compact) {
    const progress = node('progress'); progress.max = total; progress.value = count.passed; progress.setAttribute('aria-label', `ผ่าน ${count.passed} จาก ${total} วิชา`);
    root.append(node('p', `ผ่าน ${count.passed}/${total} · ไม่ผ่าน ${count.failed} · รอเกรด ${count.studying_pending} · ไม่ครบ ${count.missing_invalid}`), progress);
  }
  if (courses && total) {
    const list = node('dl'); list.className = 'coop-workspace-grid';
    for (const c of evaluation.courses) list.append(node('dt', `${c.course_code} ${c.course_name}`), node('dd', `ขั้นต่ำ ${c.minimum_grade} · ได้ ${c.actual_grade ?? '—'} · ${ELIGIBILITY_LABELS[c.status]}`));
    root.append(list);
  }
  if (!compact || evaluation.can_submit !== true) for (const reason of evaluation.reasons || []) root.append(node('p', reason));
  if (compact) {
    root.append(node('p', evaluation.status === 'pending_grades' && evaluation.can_submit === true
      ? 'ต้องอัปเดตผลการเรียนเมื่อเกรดออก การยื่นคำร้องนี้ยังไม่ถือว่าผ่านคุณสมบัติครบถ้วน'
      : evaluation.can_submit === true ? 'คำร้องยังต้องได้รับการพิจารณาจากอาจารย์และหัวหน้าภาคตามขั้นตอนเดิม' : 'กรุณาตรวจสอบข้อมูลและสาเหตุที่แสดงก่อนยื่นคำร้อง'));
    return;
  }
  root.append(node('p', evaluation.status === 'eligible'
    ? 'ผ่านการคัดกรองคุณสมบัติแล้ว คำร้องยังต้องได้รับการพิจารณาจากอาจารย์และหัวหน้าภาคตามขั้นตอนเดิม'
    : 'การอนุมัติคำร้องยังต้องผ่าน GPAX และเกรดขั้นต่ำครบทุกรายวิชา'));
}
