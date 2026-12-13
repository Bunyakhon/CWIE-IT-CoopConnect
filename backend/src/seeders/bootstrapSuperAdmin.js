const readline = require('node:readline');
async function hidden(prompt, { input = process.stdin, output = process.stdout } = {}) {
  const inputError = code => Object.assign(new Error('Secure terminal input failed'), { code });
  if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== 'function') throw inputError('TERMINAL_REQUIRED');
  return new Promise((resolve, reject) => {
    let value = '', done = false;
    const wasRaw = input.isRaw === true;
    const finish = error => {
      if (done) return;
      done = true;
      input.off('keypress', onKey); input.off('end', onEnd); input.off('close', onEnd); input.off('error', onError);
      try { input.setRawMode(wasRaw); input.pause(); output.write('\n'); } catch { error ||= inputError('INPUT_ERROR'); }
      const result = value; value = '';
      error ? reject(error) : resolve(result);
    };
    const onEnd = () => finish(inputError('INPUT_CANCELLED'));
    const onError = () => finish(inputError('INPUT_ERROR'));
    const onKey = (character, key) => {
      if ((key?.ctrl && ['c', 'd', 'z'].includes(key.name)) || key?.name === 'escape') return onEnd();
      // Node names CR "return" and LF "enter". Both end a line; neither is
      // password content (including the CRLF emitted by some Windows pastes).
      if (['return', 'enter'].includes(key?.name)) return finish();
      if (key?.name === 'backspace') { value = [...value].slice(0, -1).join(''); return; }
      if (typeof character === 'string' && !/[\x00-\x1f\x7f-\x9f]/.test(character)) {
        if (value.length + character.length > 256) return finish(inputError('INPUT_TOO_LONG'));
        value += character;
      }
    };
    try {
      output.write(prompt); readline.emitKeypressEvents(input);
      input.on('keypress', onKey); input.once('end', onEnd); input.once('close', onEnd); input.once('error', onError);
      input.setRawMode(true); input.resume();
    } catch { finish(inputError('INPUT_ERROR')); }
  });
}
// Compatibility command assigns only the approved existing Teacher. The old
// unreferenced standalone-identity helper is intentionally not exported.
if (require.main === module) {
  const cli = require('./assignTeacherAdmin');
  cli.main().catch(error => { cli.reportFailure(error); process.exitCode = 1; });
}
module.exports = { hidden };
