import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

// Shared renderer. No PDF script, link, annotation or attachment execution.
export function mountConsentPdfView({ root, blob, template, values = {}, fontSizes = {}, editable = false, onChange = () => {}, onSelect = () => {}, onRelationshipChange = null, isLive = () => true }) {
  const doc = root.ownerDocument, win = doc.defaultView;
  const node = (tag, text, cls) => { const n = doc.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; };
  let disposed = false, task, loading, pdf, page = 1, zoom = 1, mode = 'width', serial = 0, selected, timer;
  const live = () => !disposed && isLive(), bar = node('div', undefined, 'consent-pdf-toolbar'), status = node('span'); status.setAttribute('role', 'status');
  function button(label, action) { const b = node('button', label, 'teacher-button'); b.type = 'button'; b.addEventListener('click', action); return b; }
  const previous = button('หน้าก่อน', () => { if (page > 1) { page--; render().catch(() => {}); } }), next = button('หน้าถัดไป', () => { if (pdf && page < pdf.numPages) { page++; render().catch(() => {}); } });
  previous.disabled = next.disabled = true;
  bar.append(previous, status, next, button('−', () => { zoom = Math.max(.45, zoom - .15); mode = 'zoom'; render().catch(() => {}); }), button('+', () => { zoom = Math.min(2.5, zoom + .15); mode = 'zoom'; render().catch(() => {}); }), button('พอดีหน้า', () => { mode = 'page'; render().catch(() => {}); }), button('พอดีความกว้าง', () => { mode = 'width'; render().catch(() => {}); }));
  const scroll = node('div', undefined, 'consent-pdf-scroll'), sheet = node('div', undefined, 'consent-pdf-sheet'), canvas = node('canvas'), overlays = node('div', undefined, 'consent-pdf-overlays');
  sheet.append(canvas, overlays); scroll.append(sheet); root.append(bar, scroll); canvas.setAttribute('role', 'img');
  let viewport;
  function drawFields() {
    overlays.replaceChildren(); if (!editable || !viewport) return;
    for (const field of template.fields.filter(f => f.page === page - 1)) {
      const box = viewport.convertToViewportRectangle([field.x, field.y - 3, field.x + field.width, field.y + field.height - 3]);
      const input = node('input'); input.dataset.field = field.key;
      input.type = field.type === 'checkbox' ? 'checkbox' : 'text'; input.setAttribute('aria-label', field.label + (field.required ? ' (จำเป็น)' : ''));
      input.style.left = Math.min(box[0], box[2]) + 'px'; input.style.top = Math.min(box[1], box[3]) + 'px';
      input.style.width = Math.abs(box[2] - box[0]) + 'px'; input.style.height = Math.abs(box[3] - box[1]) + 'px';
      if (field.type === 'checkbox') { input.checked = values.relationship === field.value; input.setAttribute('role', 'radio'); input.setAttribute('aria-checked', String(input.checked)); }
      else { input.value = values[field.key] || ''; input.maxLength = field.max_length; input.readOnly = !field.editable; input.required = field.required;
        input.style.fontSize = (fontSizes[field.key] || field.font_size) * viewport.scale + 'px'; }
      input.addEventListener('focus', () => { selected = field; onSelect(field); });
      input.addEventListener(field.type === 'checkbox' ? 'change' : 'input', () => {
        if (!live() || !field.editable) return;
        if (field.type === 'checkbox' && onRelationshipChange) { onRelationshipChange(input.checked ? field.value : ''); drawFields(); return; }
        if (field.type === 'checkbox') { values.relationship = input.checked ? field.value : ''; if (field.value !== 'other') values.relationship_other = ''; drawFields(); }
        else values[field.key] = input.value;
        onChange();
      }); overlays.append(input);
    }
  }
  async function render() {
    const ticket = ++serial; if (!pdf || !live()) return;
    task?.cancel(); if (task) await task.promise.catch(() => {}); if (ticket !== serial || !live()) return;
    status.textContent = 'กำลังแสดงเอกสาร...';
    try {
      const p = await pdf.getPage(page); if (ticket !== serial || !live()) return;
      const base = p.getViewport({ scale: 1 }), width = Math.max(260, root.clientWidth - 32 || 780);
      const scale = mode === 'width' ? width / base.width : mode === 'page' ? Math.min(width / base.width, Math.max(300, win.innerHeight - 260) / base.height) : zoom;
      viewport = p.getViewport({ scale: Math.min(2.5, scale) }); zoom = viewport.scale;
      const dpr = Math.min(win.devicePixelRatio || 1, 2, Math.sqrt(6000000 / (viewport.width * viewport.height)));
      sheet.style.width = canvas.style.width = viewport.width + 'px'; sheet.style.height = canvas.style.height = viewport.height + 'px';
      canvas.width = Math.ceil(viewport.width * dpr); canvas.height = Math.ceil(viewport.height * dpr);
      canvas.setAttribute('aria-label', `เอกสาร หน้า ${page} จาก ${pdf.numPages}`); drawFields();
      task = p.render({ canvasContext: canvas.getContext('2d'), viewport, transform: [dpr, 0, 0, dpr, 0, 0], annotationMode: 0 }); await task.promise;
      if (ticket === serial && live()) { status.textContent = `หน้า ${page}/${pdf.numPages} · ${Math.round(zoom * 100)}%`; previous.disabled = page === 1; next.disabled = page === pdf.numPages; }
    } catch (e) { if (e.name !== 'RenderingCancelledException' && ticket === serial && live()) { status.textContent = 'แสดงเอกสารไม่สำเร็จ กรุณาปิดแล้วเปิดใหม่'; throw e; } }
  }
  const observer = new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(() => render().catch(() => {}), 120); });
  const ready = (async () => {
    loading = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false, enableXfa: false, useWasm: false, useSystemFonts: true });
    pdf = await loading.promise; if (!live()) return;
    if (pdf.numPages !== template.page_count) throw Error('เอกสารไม่พร้อมแสดง กรุณาติดต่อผู้ดูแล');
    await render(); if (live()) observer.observe(root);
  })();
  function focusField(field) { const input = overlays.querySelector(`[data-field="${field.key}"]`); input?.focus(); }
  return { ready, refresh: drawFields, focusField, get selected() { return selected; },
    dispose() { if (disposed) return; disposed = true; ++serial; clearTimeout(timer); observer.disconnect(); task?.cancel(); loading?.destroy().catch(() => {}); canvas.width = canvas.height = 0; root.replaceChildren(); } };
}
