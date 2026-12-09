const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { app } = require('electron');

const BASE = 'https://raseel-license.attiaramy89.workers.dev';
const PRODUCT = 'sada';
const PUB = { kty: 'EC', crv: 'P-256', x: 'kYcUBia8BUeQoehSPEKt0B7JNXhRVhUTy3kEXIegp8A', y: 'Yi0RIJyHsdDafMxvzw1t5kJtNLA9mo59ZrxQja2dFDE' };

let state = { status: 'unknown', key: '', exp: 0, device: '', code: '', error: '', offlineDays: 0 };

function dir() { const d = path.join(app.getPath('userData')); try { fs.mkdirSync(d, { recursive: true }); } catch (e) {} return d; }
function licPath() { return path.join(dir(), 'licence.json'); }
function devPath() { return path.join(dir(), 'device.json'); }
// A second copy in a fixed folder that does not depend on the app's userData name, so an
// update, a renamed exe or a changed profile folder can never make the program forget it.
function stableDir() {
  let b = ''; try { b = app.getPath('appData'); } catch (e) {}
  if (!b) b = os.homedir();
  const d = path.join(b, 'WeMarketing4U', 'sada'); try { fs.mkdirSync(d, { recursive: true }); } catch (e) {} return d;
}
function stableLic() { return path.join(stableDir(), 'licence.json'); }
function stableDev() { return path.join(stableDir(), 'device.json'); }
function logLine(t) { try { fs.appendFileSync(path.join(stableDir(), 'licence.log'), new Date().toISOString() + ' ' + t + '\n'); } catch (e) {} }
function writeAtomic(f, text) { const tmp = f + '.tmp'; fs.writeFileSync(tmp, text); fs.renameSync(tmp, f); }

function rawMachine() {
  const parts = [];
  try { if (process.platform === 'win32') { parts.push(require('child_process').execSync('reg query "HKLM\\SOFTWARE\\Microsoft\\Cryptography" /v MachineGuid', { windowsHide: true }).toString()); } } catch (e) {}
  try { parts.push(fs.readFileSync('/etc/machine-id', 'utf8')); } catch (e) {}
  parts.push(os.hostname(), os.cpus().length ? os.cpus()[0].model : '', String(os.totalmem()));
  return parts.join('|');
}
function deviceId() {
  for (const f of [devPath(), stableDev()]) {
    try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j && j.device) { try { if (f !== devPath()) writeAtomic(devPath(), JSON.stringify({ device: j.device }, null, 2)); else writeAtomic(stableDev(), JSON.stringify({ device: j.device }, null, 2)); } catch (e) {} return j.device; } } catch (e) {}
  }
  const h = crypto.createHash('sha256').update(rawMachine()).digest('hex');
  const id = 'DEV-' + h.slice(0, 4).toUpperCase() + '-' + h.slice(4, 8).toUpperCase() + '-' + h.slice(8, 12).toUpperCase();
  try { writeAtomic(devPath(), JSON.stringify({ device: id }, null, 2)); } catch (e) {}
  try { writeAtomic(stableDev(), JSON.stringify({ device: id }, null, 2)); } catch (e) {}
  return id;
}
function supportCode() {
  return crypto.createHash('sha256').update(deviceId() + '|sada').digest('hex').slice(0, 8).toUpperCase();
}
function b64urlToBuf(s) { return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64'); }
function decode(tok) { const p = String(tok).split('.'); if (p.length !== 3) return null; try { return JSON.parse(b64urlToBuf(p[1]).toString('utf8')); } catch (e) { return null; } }

async function verifyToken(tok) {
  try {
    const [body, sig] = String(tok).split('.');
    if (!body || !sig) return null;
    const key = await crypto.webcrypto.subtle.importKey('jwk', PUB, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const good = await crypto.webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64urlToBuf(sig), Buffer.from(body, 'utf8'));
    if (!good) return null;
    return JSON.parse(b64urlToBuf(body).toString('utf8'));
  } catch (e) { return null; }
}
function save(o) {
  const t = JSON.stringify(o, null, 2);
  for (const f of [licPath(), stableLic()]) { try { writeAtomic(f, t); } catch (e) { logLine('save failed ' + f + ' ' + (e && e.message)); } }
}
// Reads both copies; the one with the later expiry wins. A broken or missing copy is ignored.
function load() {
  let best = null;
  for (const f of [licPath(), stableLic()]) {
    try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j && j.token && j.key && (!best || (Number(j.exp) || 0) > (Number(best.exp) || 0))) best = j; } catch (e) {}
  }
  return best;
}

async function post(p, body) {
  const r = await fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  let j = {}; try { j = await r.json(); } catch (e) {}
  return { status: r.status, j };
}

async function refresh() {
  const saved = load();
  if (!saved || !saved.token) { state = { ...state, status: 'unlicensed', error: '' }; logLine('no saved licence'); return state; }
  const payload = await verifyToken(saved.token);
  const now = Date.now();
  if (!payload || payload.k !== saved.key) { state = { ...state, status: 'unlicensed', key: saved.key, error: 'ملف الترخيص المحفوظ باظ. اكتب المفتاح تاني مرة واحدة وهيتحفظ.' }; logLine('saved token invalid'); return state; }
  const daysLeft = Math.floor((payload.exp - now) / 86400000);
  state = { ...state, key: saved.key, exp: payload.exp, offlineDays: Math.max(0, daysLeft) };
  try {
    const { status, j } = await post('/checkin', { key: saved.key, machine: deviceId(), product: PRODUCT });
    if (status === 200 && j.ok) { save({ key: j.key, token: j.token, exp: j.exp }); state.status = 'licensed'; state.error = ''; logLine('checkin ok'); }
    else if (status === 409) { state.status = 'unlicensed'; state.error = j.error || 'المفتاح ده اتنقل على جهاز تاني.'; logLine('checkin 409'); }
    else if (status === 403) { state.status = 'unlicensed'; state.error = j.error || 'المفتاح ده متوقف.'; logLine('checkin 403'); }
    else { state.status = daysLeft > 0 ? 'licensed' : 'unlicensed'; state.error = daysLeft > 0 ? '' : 'الترخيص المحفوظ انتهى ومش قادر أوصل للسيرفر.'; logLine('checkin status ' + status + ' -> ' + state.status); }
  } catch (e) {
    state.status = daysLeft > 0 ? 'licensed' : 'unlicensed';
    state.error = daysLeft > 0 ? '' : 'محتاج نت عشان تجدد الترخيص.';
    logLine('checkin offline -> ' + state.status);
  }
  return state;
}

async function activate(key) {
  const clean = String(key || '').trim().toUpperCase();
  if (clean.replace(/[^A-Z0-9]/g, '').length < 8) return { ok: false, error: 'المفتاح مش صحيح. راجع الكود اللي وصلك.' };
  try {
    const { status, j } = await post('/activate', { key: clean, machine: deviceId(), product: PRODUCT });
    if (status === 200 && j.ok) { save({ key: j.key, token: j.token, exp: j.exp }); await refresh(); return { ok: true, state }; }
    return { ok: false, error: j.error || 'مش قادر أفعّل المفتاح ده.' };
  } catch (e) { return { ok: false, error: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.' }; }
}

async function init() {
  state.device = deviceId();
  state.code = supportCode();
  await refresh();
  setInterval(() => { refresh().catch(() => {}); }, 6 * 3600 * 1000);
  return state;
}
function get() { return { ...state, licensed: state.status === 'licensed', device: deviceId(), code: supportCode() }; }
function token() { const s = load(); return s ? s.token : ''; }
function licensed() { return state.status === 'licensed'; }

module.exports = { _load: load, _save: save, init, refresh, activate, get, token, licensed, PRODUCT, BASE };
