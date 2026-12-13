import { getRecruitmentCaptchaConfig } from '../api/recruitStudent.api.js';
import { organizationIcon } from './organizationUi.js';

let providerPromise;
let providerSerial = 0;
const mountedCaptchas = new WeakMap();
const CHALLENGE_TIMEOUT_MS = 120000;
let captchaSerial = 0;
const providerError = code => Object.assign(new Error('CAPTCHA provider unavailable'), { captchaCode: code });
const hasProviderApi = () => ['render', 'remove', 'reset', 'getResponse']
  .every(method => typeof window.turnstile?.[method] === 'function');

function loadProvider() {
  if (providerPromise) return providerPromise;
  // An object (or a ready() stub) is insufficient. Reuse a fully loaded API
  // without injecting another script; an in-flight load always shares its promise.
  if (hasProviderApi()) return Promise.resolve(window.turnstile);

  const ticket = ++providerSerial;
  const callbackName = `onRecruitmentTurnstileLoad${ticket}`;
  const script = document.createElement('script');
  let settled = false, scriptLoaded = false, timer, finish;
  const pending = new Promise((resolve, reject) => {
    finish = error => {
      if (settled || ticket !== providerSerial) return;
      settled = true; clearTimeout(timer);
      script.onload = script.onerror = null;
      // An attempt-specific name keeps a delayed callback from a timed-out
      // script out of a later attempt. Leave a no-op for that delayed call.
      window[callbackName] = () => {};
      if (error) {
        script.remove();
        if (providerPromise === pending) providerPromise = null;
        reject(error);
      } else resolve(window.turnstile);
    };
  });
  providerPromise = pending;
  // Register before appending the script. Cloudflare calls this when the API
  // is initialized; a DOM load event alone must not resolve the promise.
  window[callbackName] = () => finish(hasProviderApi() ? null : providerError('API_NOT_READY'));
  script.src = `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=${callbackName}`;
  script.async = true;
  script.referrerPolicy = 'no-referrer';
  script.onload = () => { scriptLoaded = true; };
  script.onerror = () => finish(providerError('SCRIPT_LOAD_FAILED'));
  timer = setTimeout(() => finish(providerError(scriptLoaded ? 'API_READINESS_TIMEOUT' : 'SCRIPT_TIMEOUT')), 15000);
  try { document.head.append(script); }
  catch { finish(providerError('SCRIPT_LOAD_FAILED')); }
  return pending;
}

// Show only numeric provider codes, never payloads, keys, tokens or arbitrary errors.
function describeProviderError(value) {
  const code = /^\d{6}$/.test(String(value)) ? String(value) : 'UNKNOWN';
  const configurationErrors = {
    '110100': 'Site Key สำหรับยืนยันความปลอดภัยไม่ถูกต้อง กรุณาติดต่อผู้ดูแล',
    '110110': 'ไม่พบ Site Key สำหรับยืนยันความปลอดภัย กรุณาติดต่อผู้ดูแล',
    '110200': 'โดเมนนี้ยังไม่ได้รับอนุญาตให้ยืนยันความปลอดภัย กรุณาติดต่อผู้ดูแล',
    '400020': 'Site Key สำหรับยืนยันความปลอดภัยไม่ถูกต้อง กรุณาติดต่อผู้ดูแล',
    '400021': 'ภูมิภาคของ Site Key ไม่ตรงกับโดเมนสคริปต์ กรุณาติดต่อผู้ดูแล',
    '400070': 'Site Key สำหรับยืนยันความปลอดภัยถูกปิดใช้งาน กรุณาติดต่อผู้ดูแล',
    '110420': 'การตั้งค่า Action สำหรับยืนยันความปลอดภัยไม่ถูกต้อง กรุณาติดต่อผู้ดูแล',
    '110430': 'ข้อมูลประกอบการยืนยันความปลอดภัยไม่ถูกต้อง กรุณาติดต่อผู้ดูแล',
    '200010': 'ระบบยืนยันความปลอดภัยได้รับสคริปต์จากแคชที่ไม่ถูกต้อง กรุณาติดต่อผู้ดูแล',
  };
  if (Object.hasOwn(configurationErrors, code))
    return { code, state: 'configuration_error', text: configurationErrors[code] };
  if (/^(102|103|104|105|106)/.test(code))
    return { code, state: 'configuration_error', text: 'เริ่มระบบยืนยันความปลอดภัยไม่ได้ กรุณาแจ้งรหัสนี้แก่ผู้ดูแล' };
  if (code === '200500')
    return { code, state: 'iframe_error', text: 'โหลดกรอบยืนยันความปลอดภัยไม่ได้ กรุณาตรวจสอบเครือข่ายและส่วนขยายที่บล็อกเนื้อหา' };
  if (code === '110500' || code === '110510')
    return { code, state: 'unsupported', text: 'เบราว์เซอร์นี้ยืนยันความปลอดภัยไม่ได้ กรุณาอัปเดตหรือใช้เบราว์เซอร์อื่น' };
  if (code === '110600' || code === '110620')
    return { code, state: 'expired', text: 'หมดเวลายืนยันความปลอดภัย กรุณายืนยันใหม่' };
  if (code === '200100')
    return { code, state: 'challenge_error', text: 'ยืนยันความปลอดภัยไม่ได้ กรุณาตรวจสอบวันเวลาของอุปกรณ์แล้วยืนยันใหม่' };
  if (/^(300|600)/.test(code))
    return { code, state: 'challenge_error', text: 'การยืนยันความปลอดภัยไม่สำเร็จ กรุณายืนยันใหม่' };
  return { code, state: 'connection_error', text: 'ยืนยันความปลอดภัยไม่ได้ กรุณาตรวจสอบการเชื่อมต่อแล้วยืนยันใหม่' };
}

export function mountRecruitmentCaptcha(container, status, { onStateChange = () => {} } = {}) {
  mountedCaptchas.get(container)?.dispose();
  const instanceId = ++captchaSerial;
  let widget = null, lastWidgetId = null, token = '', expiresAt = 0, expiryTimer, challengeTimer;
  let disposed = false, loading = false, requested = false, manualRequired = false;
  let serial = 0, compact = false, state = 'loading', renderCount = 0, retryCount = 0;
  let lastProviderCode = '', resetReason = 'initial';
  const companyFeedback = !!container.closest('.company-management-page');
  const cardFeedback = companyFeedback || !!container.closest('.recruit-public-page');
  const message = document.createElement('span'), retry = document.createElement('button');
  retry.type = 'button'; retry.className = 'recruit-verification-home captcha-retry';
  retry.textContent = 'ลองยืนยันอีกครั้ง'; retry.hidden = true;
  status.replaceChildren(message, retry); status.classList.add('recruit-captcha-status');
  let warningIcon, warningTitle;
  if (cardFeedback) {
    status.classList.add('recruit-captcha-feedback');
    warningIcon = companyFeedback ? organizationIcon(document, 'warning') : document.createElement('i');
    warningIcon.classList.add('recruit-captcha-warning-icon');
    if (!companyFeedback) warningIcon.classList.add('fa-solid', 'fa-triangle-exclamation');
    warningIcon.setAttribute('aria-hidden', 'true'); warningIcon.setAttribute('hidden', '');
    warningTitle = document.createElement('strong'); warningTitle.className = 'recruit-captcha-warning-title'; warningTitle.hidden = true;
    message.className = 'recruit-captcha-message';
    const refresh = companyFeedback ? organizationIcon(document, 'refresh') : document.createElement('i');
    if (!companyFeedback) refresh.className = 'fa-solid fa-rotate-right'; refresh.setAttribute('aria-hidden', 'true');
    retry.prepend(refresh, ' '); status.prepend(warningIcon, warningTitle);
  }
  status.setAttribute('aria-live', 'polite'); status.setAttribute('aria-atomic', 'true');
  container.classList.add('recruit-captcha-slot');

  function diagnose(event, widgetId = widget ?? lastWidgetId) {
    if (!import.meta.env.DEV) return;
    // Explicit fields only: never pass API/config/error objects or form values.
    console.debug('[Recruitment CAPTCHA]', {
      event, instanceId,
      widgetId: typeof widgetId === 'string' || typeof widgetId === 'number' ? widgetId : null,
      renderCount, retryCount,
      hostname: window.location.hostname, providerErrorCode: lastProviderCode || null,
      errorCode: status.dataset.errorCode || null, state, resetReason,
    });
  }
  function say(nextState, text, recoverable = false, code = '') {
    state = nextState;
    const warning = cardFeedback && manualRequired && ['verification_required', 'expired'].includes(state);
    if (cardFeedback) {
      status.classList.toggle('is-verification-required', warning);
      warningIcon.toggleAttribute('hidden', !warning); warningTitle.hidden = !warning;
      warningTitle.textContent = warning ? 'กรุณายืนยันความปลอดภัยอีกครั้ง' : '';
    }
    message.textContent = warning ? 'ข้อมูลที่กรอกไว้ยังคงอยู่ กรุณายืนยันใหม่ก่อนส่งข้อมูลอีกครั้ง'
      : text + (code ? ` (รหัส: ${code})` : '');
    retry.hidden = !recoverable;
    retry.disabled = loading;
    status.dataset.state = state;
    container.classList.toggle('is-unavailable', widget === null && state !== 'loading' && state !== 'retrying');
    if (code) status.dataset.errorCode = code; else delete status.dataset.errorCode;
    container.setAttribute('aria-busy', String(state === 'loading' || state === 'retrying'));
    onStateChange({ state, ready: !!token && Date.now() < expiresAt, errorCode: code });
    diagnose('state');
  }
  function clear() {
    token = ''; expiresAt = 0; clearTimeout(expiryTimer); clearTimeout(challengeTimer);
  }
  function remove() {
    clear();
    if (widget !== null && window.turnstile) {
      const id = widget;
      // Invalidate locally before calling provider code, which may re-enter.
      widget = null;
      try { window.turnstile.remove(id); diagnose('removed', id); }
      catch { diagnose('remove-failed', id); }
    }
    widget = null; container.replaceChildren();
  }
  function fail(nextState, text, code = '', reason = 'provider-error', recoverable = true) {
    if (disposed) return;
    // Terminal for this attempt: no render/reset from failure callbacks or timers.
    ++serial; loading = false; requested = false; manualRequired = true; resetReason = reason;
    remove(); say(nextState, text, recoverable, code);
  }
  function expired() {
    fail('expired', 'การยืนยันหมดอายุ กรุณากดลองยืนยันอีกครั้งก่อนส่งข้อมูล', '', 'token-expired');
  }
  async function show({ retrying = false } = {}) {
    if (disposed || loading || widget !== null || manualRequired) return;
    requested = true;
    // Hidden dialogs start only when they have a usable width. A failure cannot
    // re-enter this path through ResizeObserver because requested is cleared.
    say(retrying ? 'retrying' : 'loading', retrying ? 'กำลังเริ่มการยืนยันใหม่...' : 'กำลังโหลดการยืนยันความปลอดภัย...');
    if (container.getBoundingClientRect().width <= 0) return;
    loading = true; const ticket = ++serial; retry.disabled = true;
    clear();
    try {
      const sitekey = import.meta.env.VITE_TURNSTILE_SITE_KEY;
      if (typeof sitekey !== 'string' || !sitekey.trim()) throw providerError('SITE_KEY_MISSING');
      let config;
      try { config = await getRecruitmentCaptchaConfig(); }
      catch { throw providerError('CONFIG_UNAVAILABLE'); }
      if (disposed || ticket !== serial) return;
      if (!config || (config.action !== null && (typeof config.action !== 'string' || !/^[a-zA-Z0-9_-]{1,32}$/.test(config.action))))
        throw providerError('CONFIG_INVALID');
      const action = config.action || import.meta.env.VITE_TURNSTILE_ACTION || undefined;
      if (action !== undefined && (typeof action !== 'string' || !/^[a-zA-Z0-9_-]{1,32}$/.test(action)))
        throw providerError('ACTION_INVALID');
      const api = await loadProvider();
      if (disposed || ticket !== serial) return;
      const width = container.getBoundingClientRect().width;
      if (width <= 0) return;
      compact = width < 300;
      container.classList.toggle('is-compact', compact);
      say('awaiting', 'กรุณายืนยันความปลอดภัยก่อนส่งข้อมูล');
      const active = () => !disposed && ticket === serial;
      let accepting = true;
      renderCount += 1; diagnose('render-start');
      const renderedWidget = api.render(container, {
        sitekey, action, theme: 'light', size: compact ? 'compact' : 'normal',
        retry: 'never', 'refresh-expired': 'manual', 'refresh-timeout': 'manual',
        callback: value => {
          if (!active() || !accepting) return;
          accepting = false;
          if (typeof value !== 'string' || !value.trim() || value.length > 2048) {
            fail('challenge_error', 'การยืนยันไม่สำเร็จ กรุณากดลองยืนยันอีกครั้ง', 'TOKEN_INVALID', 'invalid-token'); return;
          }
          clear(); token = value; expiresAt = Date.now() + 290000;
          expiryTimer = setTimeout(expired, 290000);
          say('verified', 'ยืนยันความปลอดภัยแล้ว พร้อมส่งข้อมูล');
        },
        'expired-callback': () => { if (active()) expired(); },
        'error-callback': value => {
          if (active()) {
            const error = describeProviderError(value);
            lastProviderCode = error.code === 'UNKNOWN' ? '' : error.code;
            fail(error.state, error.text, error.code, 'provider-error');
          }
          return true;
        },
        'timeout-callback': () => {
          if (active()) fail('expired', 'หมดเวลายืนยันความปลอดภัย กรุณากดลองยืนยันอีกครั้ง', '', 'provider-timeout');
        },
        'unsupported-callback': () => {
          if (active()) fail('unsupported', 'เบราว์เซอร์นี้ไม่รองรับการยืนยัน กรุณาอัปเดตหรือใช้เบราว์เซอร์อื่น', 'UNSUPPORTED_BROWSER', 'unsupported-browser', false);
        },
      });
      // A provider can call back synchronously inside render(). If that attempt
      // already failed/disposed, remove the returned ID instead of retaining it.
      if (!active()) {
        if (renderedWidget !== null && renderedWidget !== undefined) {
          try { api.remove(renderedWidget); diagnose('stale-render-removed', renderedWidget); }
          catch { diagnose('remove-failed', renderedWidget); }
        }
        return;
      }
      if (renderedWidget === null || renderedWidget === undefined) throw providerError('RENDER_FAILED');
      widget = renderedWidget; lastWidgetId = widget; diagnose('rendered');
      if (accepting) challengeTimer = setTimeout(() => {
        if (active()) fail('connection_error', 'การยืนยันใช้เวลานานเกิน 2 นาที กรุณาตรวจสอบการเชื่อมต่อแล้วกดลองยืนยันอีกครั้ง', 'CHALLENGE_TIMEOUT', 'challenge-timeout');
      }, CHALLENGE_TIMEOUT_MS);
    } catch (error) {
      if (!disposed && ticket === serial) {
        const code = ['SITE_KEY_MISSING', 'CONFIG_INVALID', 'ACTION_INVALID', 'CONFIG_UNAVAILABLE',
          'SCRIPT_TIMEOUT', 'SCRIPT_LOAD_FAILED', 'API_READINESS_TIMEOUT', 'API_NOT_READY'].includes(error?.captchaCode)
          ? error.captchaCode : 'RENDER_FAILED';
        const configuration = ['SITE_KEY_MISSING', 'CONFIG_INVALID', 'ACTION_INVALID'].includes(code);
        fail(configuration ? 'configuration_error' : 'connection_error', configuration
          ? 'การตั้งค่าการยืนยันความปลอดภัยไม่ครบหรือไม่ถูกต้อง กรุณาติดต่อผู้ดูแล'
          : code === 'CONFIG_UNAVAILABLE' ? 'โหลดการตั้งค่าการยืนยันไม่ได้ กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่'
            : 'โหลดระบบยืนยันความปลอดภัยไม่ได้ กรุณาตรวจสอบเครือข่ายหรือการบล็อกเนื้อหาแล้วลองใหม่', code, 'load-or-render-error');
      }
    } finally {
      if (!disposed && ticket === serial) { loading = false; retry.disabled = false; container.setAttribute('aria-busy', 'false'); }
    }
  }
  function reset({ code = '', reason = 'request-outcome' } = {}) {
    if (disposed) return;
    if (manualRequired && lastProviderCode) { diagnose('reset-ignored-after-provider-error'); return; }
    const reasons = ['request-outcome', 'submission-request-failed', 'magic-link-request-complete',
      'company-submission-request-failed', 'layout-width-change'];
    const resetText = reason === 'layout-width-change'
      ? 'พื้นที่แสดงผลแคบลง กรุณากดลองยืนยันอีกครั้งเพื่อใช้ขนาดที่เหมาะสม'
      : 'กรุณากดลองยืนยันอีกครั้งก่อนส่งข้อมูล';
    // Reset invalidates credentials but does not create another challenge.
    // Only the Retry button can leave this terminal/manual state.
    const nextState = code === 'CAPTCHA_EXPIRED_OR_USED' ? 'expired'
      : code === 'CAPTCHA_INVALID' ? 'challenge_error'
        : code === 'CAPTCHA_UNAVAILABLE' ? 'connection_error' : cardFeedback ? 'verification_required' : 'awaiting';
    const text = code === 'CAPTCHA_EXPIRED_OR_USED' ? 'การยืนยันเดิมหมดอายุหรือถูกใช้แล้ว กรุณากดลองยืนยันอีกครั้ง'
      : code === 'CAPTCHA_INVALID' ? 'การยืนยันเดิมไม่ผ่าน กรุณากดลองยืนยันอีกครั้ง'
        : code === 'CAPTCHA_UNAVAILABLE' ? 'ระบบตรวจสอบการยืนยันยังไม่พร้อม กรุณาลองยืนยันอีกครั้งภายหลัง' : resetText;
    fail(nextState, text, '', reasons.includes(reason) ? reason : 'request-outcome');
  }
  function currentToken() {
    if (token && Date.now() >= expiresAt) expired();
    return token;
  }
  function takeToken() {
    const value = currentToken();
    if (!value) {
      if (state === 'awaiting' && !manualRequired) say('awaiting', 'กรุณายืนยันความปลอดภัยก่อนส่งข้อมูล');
      return '';
    }
    clear(); say('awaiting', 'ใช้การยืนยันสำหรับส่งข้อมูลแล้ว'); return value;
  }
  function retryManually() {
    if (disposed || loading || retry.hidden || retry.disabled) return;
    manualRequired = false; lastProviderCode = ''; lastWidgetId = null;
    retryCount += 1; resetReason = 'manual-retry';
    show({ retrying: true });
  }
  retry.addEventListener('click', retryManually);
  const resize = () => {
    const width = container.getBoundingClientRect().width;
    if (disposed || loading || manualRequired || !requested || width <= 0) return;
    if (widget === null) {
      if (state === 'loading' || state === 'retrying') show({ retrying: state === 'retrying' });
    } else if (!compact && width < 300) {
      // A compact widget also fits wide layouts. Never auto-upgrade it or render
      // from resize; only invalidate a normal widget that no longer fits.
      reset({ reason: 'layout-width-change' });
    }
  };
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  if (observer) observer.observe(container); else window.addEventListener('resize', resize);
  function dispose() {
    if (disposed) return;
    disposed = true; ++serial; loading = false; requested = false;
    resetReason = 'dispose'; observer?.disconnect(); window.removeEventListener('resize', resize);
    retry.removeEventListener('click', retryManually);
    remove(); say('disposed', ''); retry.remove();
    mountedCaptchas.delete(container);
  }
  const handle = {
    show, reset, dispose, takeToken,
    setMessage: text => { if (state === 'awaiting' && !manualRequired) say('awaiting', text); },
    get token() { return currentToken(); },
  };
  mountedCaptchas.set(container, handle);
  return handle;
}
