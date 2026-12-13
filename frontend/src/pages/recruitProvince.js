import areas from '../data/thai-addresses/areas.json' with { type: 'json' };

// The existing snapshot retains nested geographic paths, not geographic IDs.
const normalize = value => String(value ?? '').replace(/\s+/gu, '').normalize('NFC');
const defaultFields = [
  { key: 'province', name: 'companyProvince', label: 'จังหวัด', placeholder: 'เลือกหรือค้นหาจังหวัด' },
  { key: 'district', name: 'companyDistrict', label: 'อำเภอ/เขต', placeholder: 'เลือกหรือค้นหาอำเภอ/เขต', prerequisite: 'กรุณาเลือกจังหวัดก่อน' },
  { key: 'subdistrict', name: 'companySubdistrict', label: 'ตำบล/แขวง', placeholder: 'เลือกหรือค้นหาตำบล/แขวง', prerequisite: 'กรุณาเลือกอำเภอ/เขตก่อน' },
];
function matchRow(rows, value) {
  const name = normalize(value);
  if (!name) return null;
  const matches = rows.filter(row => normalize(row[0]) === name);
  // Never guess if names are ambiguous within the same parent.
  return matches.length === 1 ? matches[0] : null;
}

export function isRecruitAddressPath(address) {
  const province = matchRow(areas, address.province);
  const district = matchRow(province?.[1] || [], address.district);
  return !!matchRow(district?.[1] || [], address.subdistrict);
}

export function mountRecruitAddressSearch(form, { fieldNames = {}, popupRoot = document.body } = {}) {
  const fields = defaultFields.map(field => ({ ...field, name: fieldNames[field.key] || field.name }));
  const inputs = Object.fromEntries(fields.map(field => [field.key, form.elements.namedItem(field.name)]));
  const controls = new Map();
  let selected = { province: null, district: null, subdistrict: null };
  let notifying = false;
  const rowsFor = key => key === 'province' ? areas
    : key === 'district' ? selected.province?.[1] || [] : selected.district?.[1] || [];

  function reconcile({ restore = false, notify = false } = {}) {
    const previous = selected, changed = new Set();
    const clear = key => {
      if (inputs[key].value !== '' || inputs[key].getAttribute('aria-invalid') === 'true') {
        inputs[key].value = ''; changed.add(inputs[key]);
      }
    };
    const province = matchRow(areas, inputs.province.value);
    if (!province || (!restore && province !== previous.province)) { clear('district'); clear('subdistrict'); }
    const district = matchRow(province?.[1] || [], inputs.district.value);
    if (!district || (!restore && district !== previous.district)) clear('subdistrict');
    const subdistrict = matchRow(district?.[1] || [], inputs.subdistrict.value);
    selected = { province, district, subdistrict };

    for (const field of fields) {
      const input = inputs[field.key], row = selected[field.key];
      if (restore) {
        if (row && input.value !== row[0]) { input.value = row[0]; changed.add(input); }
        else if (!row && field.key !== 'province') clear(field.key);
      }
      input.disabled = field.key === 'district' ? !province : field.key === 'subdistrict' ? !district : false;
      input.placeholder = input.disabled ? field.prerequisite : field.placeholder;
      input.setCustomValidity(input.value !== '' && !row
        ? `กรุณาเลือกหรือกรอก${field.label}ให้ตรงกับรายการ${field.key === 'province' ? '' : 'ในพื้นที่ที่เลือก'}` : '');
      const control = controls.get(field.key);
      if (control) {
        control.toggle.disabled = input.disabled;
        if (input.disabled || (field.key === 'district' && province !== previous.province)
          || (field.key === 'subdistrict' && district !== previous.district) || restore) control.close();
      }
    }
    // Existing field feedback and form/draft listeners receive changes after the whole path is consistent.
    if (notify && !notifying) {
      notifying = true;
      try { changed.forEach(input => input.dispatchEvent(new Event('change', { bubbles: true }))); }
      finally { notifying = false; }
    }
  }
  function commit(input) {
    reconcile({ notify: true });
    const field = fields.find(field => inputs[field.key] === input);
    const row = field && selected[field.key];
    if (row && input.value !== row[0]) {
      input.value = row[0];
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  for (const field of fields) {
    controls.set(field.key, mountAddressCombobox(inputs[field.key], {
      popupRoot,
      label: field.label,
      getOptions: () => {
        const rows = rowsFor(field.key);
        return rows.filter(row => matchRow(rows, row[0]) === row).map(row => row[0]).sort((a, b) => a.localeCompare(b, 'th'));
      },
      canonicalValue: () => selected[field.key]?.[0],
      onEdit: () => { if (!notifying) reconcile({ notify: true }); },
      onCommit: () => commit(inputs[field.key]),
      onOpen: () => controls.forEach((control, key) => { if (key !== field.key) control.close(); }),
    }));
  }
  // Browser/draft hydration restores only descendants belonging to the restored parent path.
  reconcile({ restore: true });
  return {
    syncValidity: () => reconcile(),
    commit,
    refresh: () => reconcile({ restore: true, notify: true }),
    dispose: () => controls.forEach(control => control.dispose()),
  };
}

function mountAddressCombobox(input, { label, getOptions, canonicalValue, onEdit, onCommit, onOpen, popupRoot }) {
  const wrapper = input.closest('.recruit-province-combobox');
  const toggle = wrapper.querySelector('button');
  const popup = document.createElement('div');
  popup.className = 'recruit-province-popup';
  popup.hidden = true;
  const list = document.createElement('ul');
  list.id = input.getAttribute('aria-controls');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', label);
  const empty = document.createElement('p');
  empty.setAttribute('role', 'status');
  empty.textContent = `ไม่พบ${label}ที่ค้นหา`;
  popup.append(list, empty);
  popupRoot.append(popup);
  let open = false, active = -1, choices = [], composing = false, selecting = false;
  const listeners = [];
  const listen = (target, name, handler, options) => {
    target.addEventListener(name, handler, options);
    listeners.push(() => target.removeEventListener(name, handler, options));
  };
  function close() {
    open = false;
    popup.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  }
  function position() {
    if (!open) return;
    const rect = input.getBoundingClientRect();
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop || 0, left = viewport?.offsetLeft || 0;
    const height = viewport?.height || window.innerHeight;
    const width = viewport?.width || document.documentElement.clientWidth;
    if (rect.bottom < top || rect.top > top + height) { close(); return; }
    const below = top + height - rect.bottom - 8, above = rect.top - top - 8;
    const upward = below < 160 && above > below;
    const available = Math.max(0, Math.min(264, upward ? above : below));
    popup.style.width = `${Math.max(0, Math.min(rect.width, width - 16))}px`;
    popup.style.left = `${Math.max(left + 8, Math.min(rect.left, left + width - popup.offsetWidth - 8))}px`;
    popup.style.maxHeight = `${available}px`;
    popup.style.top = `${upward ? Math.max(top + 8, rect.top - popup.offsetHeight - 4) : rect.bottom + 4}px`;
  }
  function activate(index) {
    active = index;
    [...list.children].forEach((option, i) => { option.dataset.active = String(i === active); });
    const option = list.children[active];
    if (option) {
      input.setAttribute('aria-activedescendant', option.id);
      // Scroll only the popup, keeping the form and sticky sidebar in place.
      const start = option.offsetTop, end = start + option.offsetHeight;
      if (start < popup.scrollTop) popup.scrollTop = start;
      else if (end > popup.scrollTop + popup.clientHeight) popup.scrollTop = end - popup.clientHeight;
    } else input.removeAttribute('aria-activedescendant');
  }
  function choose(name) {
    if (input.disabled || input.readOnly) return;
    input.value = name;
    onEdit();
    close();
    input.focus();
    selecting = true;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    selecting = false;
  }
  function render(query) {
    const term = normalize(query);
    choices = getOptions().filter(name => normalize(name).includes(term));
    list.replaceChildren();
    choices.forEach((name, index) => {
      const option = document.createElement('li');
      option.id = `${list.id}-${index}`;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(name === canonicalValue()));
      option.textContent = name;
      option.addEventListener('pointerdown', event => event.preventDefault());
      option.addEventListener('click', () => choose(name));
      list.append(option);
    });
    empty.hidden = choices.length > 0;
    popup.scrollTop = 0;
    position();
    activate(choices.indexOf(canonicalValue()));
  }
  function show(query = '') {
    if (input.disabled || input.readOnly) return;
    onOpen();
    open = true;
    popup.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    render(query);
  }
  listen(input, 'click', () => { if (!open) show(); });
  listen(toggle, 'pointerdown', event => event.preventDefault());
  listen(toggle, 'click', () => { input.focus(); if (open) close(); else show(); });
  listen(input, 'input', event => {
    if (!selecting) onEdit();
    if (!selecting && !composing && !event.isComposing && document.activeElement === input) show(input.value);
  });
  listen(input, 'change', () => { if (!selecting) onEdit(); });
  listen(input, 'compositionstart', () => { composing = true; });
  listen(input, 'compositionend', () => { composing = false; onEdit(); show(input.value); });
  if (popupRoot !== document.body) {
    // Handle an open modal combobox before the shared dialog's document-level
    // Escape guard. A second Escape can then close the dialog as usual.
    listen(window, 'keydown', event => {
      if (event.target !== input || event.key !== 'Escape' || !open || composing || event.isComposing) return;
      event.preventDefault(); event.stopImmediatePropagation(); close();
    }, true);
  }
  listen(input, 'keydown', event => {
    if (composing || event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) show();
      if (choices.length) activate(event.key === 'ArrowDown'
        ? (active + 1) % choices.length : (active <= 0 ? choices.length : active) - 1);
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      if (active >= 0) choose(choices[active]);
      else { onCommit(); close(); }
    } else if (event.key === 'Escape' && open) {
      event.preventDefault(); close();
    } else if (event.key === 'Tab') { onCommit(); close(); }
  });
  listen(input, 'blur', () => { onCommit(); close(); });
  listen(document, 'pointerdown', event => {
    if (!wrapper.contains(event.target) && !popup.contains(event.target)) close();
  });
  listen(window, 'resize', position);
  listen(window, 'scroll', position, true);
  if (window.visualViewport) {
    listen(window.visualViewport, 'resize', position);
    listen(window.visualViewport, 'scroll', position);
  }
  return {
    close, toggle,
    dispose() { close(); listeners.forEach(remove => remove()); popup.remove(); },
  };
}
