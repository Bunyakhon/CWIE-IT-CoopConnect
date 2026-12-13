// H04 authenticated image reads only. Each page owns its Blob URLs and request generation.
export function mountHeadTeacherImages({ document, getToken, request, fallback, onUnauthorized = () => {} }) {
  const target = document.defaultView, entries = new Map();
  let generation = 0, queue = [], running = 0;
  const current = entry => entry.generation === generation && entry.token === getToken() && !!entry.token && entries.get(entry.id) === entry;
  const observer = typeof target.IntersectionObserver === 'function' ? new target.IntersectionObserver(records => {
    for (const record of records) if (record.isIntersecting) {
      observer.unobserve(record.target);
      const entry = entries.get(record.target.dataset.teacherImage);
      if (entry) enqueue(entry);
    }
  }, { rootMargin: '120px' }) : null;

  function paint(entry) {
    for (const view of entry.views) {
      view.root.dataset.state = entry.state;
      view.root.setAttribute('aria-busy', String(['queued', 'loading', 'decoding'].includes(entry.state)));
      if (entry.url) {
        if (view.image.getAttribute('src') !== entry.url) {
          view.image.hidden = true; view.placeholder.hidden = false; view.image.src = entry.url;
        }
      } else {
        view.image.hidden = true; view.image.removeAttribute('src'); view.placeholder.hidden = false;
      }
    }
  }
  function release(entry) {
    if (entry.url) target.URL.revokeObjectURL(entry.url);
    entry.url = null;
  }
  function enqueue(entry) {
    if (!current(entry) || entry.state !== 'idle') return;
    entry.state = 'queued'; queue.push(entry); paint(entry); pump();
  }
  function pump() {
    while (running < 4 && queue.length) {
      const entry = queue.shift();
      if (!current(entry)) continue;
      ++running; entry.state = 'loading'; entry.controller = new target.AbortController(); paint(entry);
      read(entry).finally(() => { --running; pump(); });
    }
  }
  async function read(entry) {
    try {
      const blob = await request(entry.id, { signal: entry.controller.signal });
      if (!current(entry)) return;
      if (!(blob instanceof target.Blob) || !['image/jpeg', 'image/png', 'image/webp'].includes(blob.type)
        || !blob.size || blob.size > 5 * 1024 * 1024) throw Error('Invalid profile image');
      entry.url = target.URL.createObjectURL(blob); entry.state = 'decoding'; paint(entry);
    } catch (error) {
      if (!current(entry)) return;
      release(entry); entry.state = error.status === 404 ? 'empty' : 'error'; paint(entry);
      if (error.status === 401) {
        try { await onUnauthorized(error, entry.token); } catch { /* The owning view handles session feedback. */ }
      }
    }
  }
  function avatar(id, { eager = false } = {}) {
    let entry = entries.get(id);
    if (!entry) {
      entry = { id, token: getToken(), generation, views: new Set(), state: 'idle', url: null, controller: null };
      entries.set(id, entry);
    }
    const root = document.createElement('span'), image = document.createElement('img'), placeholder = document.createElement('span');
    placeholder.className = 'head-teacher-avatar-fallback'; placeholder.append(fallback());
    root.className = 'head-teacher-avatar'; root.dataset.teacherImage = id; root.setAttribute('aria-hidden', 'true');
    image.alt = ''; image.width = image.height = 44; image.decoding = 'async'; image.hidden = true;
    const view = { root, image, placeholder }; entry.views.add(view); root.append(placeholder, image);
    image.addEventListener('load', () => {
      if (!entry.views.has(view) || !current(entry) || !entry.url || image.getAttribute('src') !== entry.url) return;
      entry.state = 'ready'; root.dataset.state = 'ready'; root.setAttribute('aria-busy', 'false');
      image.hidden = false; placeholder.hidden = true;
    });
    image.addEventListener('error', () => {
      if (!entry.views.has(view) || !current(entry) || !entry.url || image.getAttribute('src') !== entry.url) return;
      release(entry); entry.state = 'error'; paint(entry);
    });
    paint(entry);
    if (eager || !observer) enqueue(entry); else observer.observe(root);
    return root;
  }
  function reset() {
    ++generation; queue = []; observer?.disconnect();
    for (const entry of entries.values()) {
      entry.controller?.abort(); release(entry); entry.state = 'idle'; paint(entry);
    }
    entries.clear();
  }
  function prune() {
    for (const entry of entries.values()) for (const view of entry.views) if (!view.root.isConnected) {
      observer?.unobserve(view.root); entry.views.delete(view); view.image.removeAttribute('src');
    }
  }
  return { avatar, reset, prune };
}
