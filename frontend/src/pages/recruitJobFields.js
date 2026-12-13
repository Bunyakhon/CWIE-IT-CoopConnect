import { isJobCategory, jobCategoryLabel, populateJobCategorySelect } from '../data/jobCategories.js';

const legacyCategoryNotes = new WeakMap();

export function syncRecruitJobCategory(card) {
  const select = card.querySelector('[data-job-field="category"]');
  const legacy = legacyCategoryNotes.get(select);
  if (select.value) legacyCategoryNotes.delete(select);
  select.setCustomValidity(select.value && !isJobCategory(select.value)
    ? 'กรุณาเลือกหมวดหมู่งานจากรายการที่กำหนด' : '');
  const description = card.querySelector('.recruit-category-description');
  description.textContent = legacy && !select.value
    ? `หมวดเดิม: ${jobCategoryLabel(legacy)} · กรุณาเลือกหมวด IT/INE ก่อนบันทึก`
    : select.value;
  description.hidden = !select.value && !legacy;
  select.title = jobCategoryLabel(select.value) || 'เลือกหมวดหมู่งาน';
}

export function createRecruitJobCard({ key, onRemove = () => {}, onChange = () => {} }) {

  const card = document.createElement("article");

  card.className = "recruit-job-card";
  card.dataset.jobKey = key;
  card.innerHTML = `
    <div class="recruit-job-card__header">
      <div>
        <p class="recruit-job-card__eyebrow">JOB POSTING</p>
        <h3 class="recruit-job-card__title">ตำแหน่งที่ 1</h3>
      </div>
      <button class="recruit-remove-job" type="button" hidden>
        <i class="fa-solid fa-trash-can" aria-hidden="true"></i>
        ลบตำแหน่ง
      </button>
    </div>

    <div class="recruit-fields recruit-fields--job">
      <div class="recruit-field">
        <label for="${key}-title">ชื่อตำแหน่ง <span aria-hidden="true">*</span></label>
        <input id="${key}-title" name="${key}-title" type="text" required data-job-field="title" />
        <p class="recruit-field__error" aria-live="polite"></p>
      </div>
      <div class="recruit-field">
        <label for="${key}-category">หมวดหมู่งาน <span aria-hidden="true">*</span></label>
        <select id="${key}-category" name="${key}-category" required data-job-field="category">
          <option value="">เลือกหมวดหมู่งาน</option>
        </select>
        <p id="${key}-category-description" class="recruit-category-description" hidden></p>
        <p class="recruit-field__error" aria-live="polite"></p>
      </div>
      <div class="recruit-field recruit-field--wide">
        <label for="${key}-description">รายละเอียดงาน <span aria-hidden="true">*</span></label>
        <textarea id="${key}-description" name="${key}-description" rows="5" required data-job-field="description" placeholder="อธิบายลักษณะงาน ความรับผิดชอบ และคุณสมบัติที่เกี่ยวข้อง"></textarea>
        <p class="recruit-field__error" aria-live="polite"></p>
      </div>
      <div class="recruit-field">
        <label for="${key}-quota">จำนวนที่รับ <span aria-hidden="true">*</span></label>
        <input id="${key}-quota" name="${key}-quota" type="number" min="1" step="1" inputmode="numeric" required data-job-field="quota" placeholder="เช่น 2" />
        <p class="recruit-field__error" aria-live="polite"></p>
      </div>
      <div class="recruit-field">
        <label for="${key}-compensation">เบี้ยเลี้ยง / ค่าตอบแทน <span aria-hidden="true">*</span></label>
        <input id="${key}-compensation" name="${key}-compensation" type="text" required data-job-field="compensation" placeholder="เช่น 300 บาท/วัน, ตามตกลง หรือ ไม่ระบุ" />
        <p class="recruit-field__error" aria-live="polite"></p>
      </div>
      <div class="recruit-field">
        <label for="${key}-work-days">จำนวนวันทำงาน / สัปดาห์ <span aria-hidden="true">*</span></label>
        <select id="${key}-work-days" name="${key}-work-days" required data-job-field="workDaysPerWeek">
          <option value="">เลือกจำนวนวัน</option>
          <option value="1">1 วัน/สัปดาห์</option>
          <option value="2">2 วัน/สัปดาห์</option>
          <option value="3">3 วัน/สัปดาห์</option>
          <option value="4">4 วัน/สัปดาห์</option>
          <option value="5">5 วัน/สัปดาห์</option>
          <option value="6">6 วัน/สัปดาห์</option>
          <option value="7">7 วัน/สัปดาห์</option>
        </select>
        <p class="recruit-field__error" aria-live="polite"></p>
      </div>
      <fieldset class="recruit-field recruit-work-modes" data-job-work-modes>
        <legend>รูปแบบการทำงาน <span aria-hidden="true">*</span></legend>
        <div class="recruit-work-modes__options">
          <label><input type="checkbox" value="onsite" data-work-mode /> On-site</label>
          <label><input type="checkbox" value="work_from_home" data-work-mode /> Work From Home</label>
          <label><input type="checkbox" value="hybrid" data-work-mode /> Hybrid</label>
        </div>
        <p class="recruit-field__error" aria-live="polite"></p>
      </fieldset>
    </div>
  `;

  card.categoryReady = populateJobCategorySelect(card.querySelector('[data-job-field="category"]'));
  syncRecruitJobCategory(card);

  card.querySelector(".recruit-remove-job").addEventListener("click", () => {
    const adjacent = card.nextElementSibling || card.previousElementSibling;
    card.remove();
    onRemove();
    adjacent?.querySelector('[data-job-field="title"]')?.focus();
  });

  card.querySelectorAll('.recruit-field').forEach((field, index) => {
    const error = field.querySelector('.recruit-field__error');
    if (!error) return;
    error.id = `${key}-error-${index}`;
    field.querySelectorAll('input, select, textarea').forEach(control => control.setAttribute('aria-describedby',
      control.matches('[data-job-field="category"]') ? `${key}-category-description ${error.id}` : error.id));
  });

  card.querySelectorAll("input, select, textarea").forEach((control) => {
    const changed = () => { syncRecruitJobCategory(card); onChange(control); };
    control.addEventListener("input", changed);
    control.addEventListener("change", changed);
  });

  return card;
}

export function readRecruitJobCard(card) {
  const field = key => card.querySelector(`[data-job-field="${key}"]`).value.trim();
  return { title: field('title'), category: field('category'), description: field('description'), quota: Number(field('quota')),
    compensation: field('compensation'), workDaysPerWeek: Number(field('workDaysPerWeek')),
    workModes: [...card.querySelectorAll('[data-work-mode]:checked')].map(input => input.value) };
}

export function fillRecruitJobCard(card, job) {
  // Fill ordinary fields immediately; classify the stored category after catalog loading.
  const fields = { title: job.title, description: job.description, quota: job.quota,
    compensation: job.compensation_text, workDaysPerWeek: job.work_days_per_week };
  for (const [key, value] of Object.entries(fields)) card.querySelector(`[data-job-field="${key}"]`).value = value ?? '';
  for (const input of card.querySelectorAll('[data-work-mode]')) input.checked = job.workModes.includes(input.value);
  card.categoryReady.then(ready => { if (ready) fillCategory(card, job); });
}
function fillCategory(card, job) {
  const category = card.querySelector('[data-job-field="category"]');
  legacyCategoryNotes.delete(category);
  if (job.category && !isJobCategory(job.category)) {
    // Preserve the stored label as a note; dropdown choices are active IT only.
    legacyCategoryNotes.set(category, job.category);
  }
  category.value = isJobCategory(job.category) ? job.category : '';
  syncRecruitJobCategory(card);
}

