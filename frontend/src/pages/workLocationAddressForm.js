import { mountProfileAddressSearch, formatThaiAddress } from './studentProfileAddress.js';
import { workspaceUi } from './coopWorkspaceUi.js';

export function mountWorkLocationAddress({ root, onChange }) {
  const document = root.ownerDocument, { node } = workspaceUi(document), inputs = new Map(), labels = new Map();
  const fields = node('div', undefined, 'work-location-address-grid');
  for (const [key,label] of [['house_no','บ้านเลขที่ / อาคาร'],['moo','หมู่ที่'],['soi','ซอย'],['road','ถนน'],['province','จังหวัด'],['postal_code','รหัสไปรษณีย์'],['district','อำเภอ / เขต'],['subdistrict','ตำบล / แขวง']]) {
    const group = node('div', undefined, 'form-group'), caption = node('label', label), input = node('input'); input.type = 'text'; input.id = `work-location-${key}`; input.maxLength = key === 'postal_code' ? 5 : 200;
    caption.htmlFor = input.id; group.append(caption,input); fields.append(group); inputs.set(key,input); labels.set(key,caption);
  }
  const legacy = node('div',undefined,'work-location-legacy'), useLabel = node('label'), useParts = node('input'); useParts.type = 'checkbox';
  useLabel.append(useParts,node('span','ใช้ที่อยู่จากช่องย่อยแทนข้อความเดิม')); const legacyLabel = node('label','ที่อยู่ข้อความเดิม (ระบบไม่แยกช่องให้อัตโนมัติ)'), text = node('textarea'); text.maxLength = 2000; text.rows = 3; legacyLabel.append(text); legacy.append(useLabel,legacyLabel);
  const preview = node('section',undefined,'work-location-preview'); preview.append(node('h4','ตัวอย่างที่อยู่')); const output = node('p'); output.setAttribute('aria-live','polite'); preview.append(output);
  root.append(fields,legacy,preview);
  let hasLegacy = false, disabled = true;
  const parts = () => Object.fromEntries([...inputs].map(([key,input]) => [key,input.value.trim().replace(/\s+/gu,' ')]));
  const structured = () => !hasLegacy || useParts.checked;
  const values = () => { const current = parts(); return {address:structured()?formatThaiAddress(current):text.value.trim(),address_components:structured()&&Object.values(current).some(Boolean)?current:null}; };
  const search = mountProfileAddressSearch({document,inputs,postalLookup:true,onChange:() => { update(); onChange(); }});
  search.control('postal_code').addEventListener('input', () => search.control('postal_code').setCustomValidity(''));
  function update() {
    const province = inputs.get('province').value.replace(/^(?:จังหวัด\s*|จ\.\s*)/u,'').trim(), bangkok = province === 'กรุงเทพมหานคร';
    labels.get('district').textContent = province ? bangkok ? 'เขต' : 'อำเภอ' : 'อำเภอ / เขต'; labels.get('subdistrict').textContent = province ? bangkok ? 'แขวง' : 'ตำบล' : 'ตำบล / แขวง';
    search.control('district').placeholder = bangkok ? 'ค้นหาเขต' : 'ค้นหาอำเภอ / เขต'; search.control('subdistrict').placeholder = bangkok ? 'ค้นหาแขวง' : 'ค้นหาตำบล / แขวง';
    for (const input of inputs.values()) input.disabled = disabled || !structured();
    text.disabled = disabled || structured(); useParts.disabled = disabled; legacy.hidden = !hasLegacy; search.refresh();
    output.textContent = values().address || 'กรอกที่อยู่เพื่อแสดงตัวอย่าง';
  }
  fields.addEventListener('input',event => { if ([...inputs.values()].includes(event.target)) { update(); onChange(); } });
  text.addEventListener('input',() => { update(); onChange(); }); useParts.addEventListener('change',() => { update(); onChange(); });
  return {
    values, signature:() => ({parts:parts(),legacy:text.value,use_parts:useParts.checked}),
    restore(row) { hasLegacy = !!row?.address && !row?.address_components; text.value = hasLegacy ? row.address : ''; useParts.checked = !hasLegacy; for (const [key,input] of inputs) input.value = row?.address_components?.[key] || ''; search.control('postal_code').setCustomValidity(''); update(); },
    setDisabled(value) { disabled = value; update(); },
    validate() {
      const code = inputs.get('postal_code').value; const control = search.control('postal_code'); control.setCustomValidity(structured() && code && !/^\d{5}$/.test(code) ? 'กรุณาระบุรหัสไปรษณีย์ 5 หลัก' : '');
      return control.reportValidity();
    },
  };
}
