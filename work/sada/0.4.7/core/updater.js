'use strict';
// Self-update for Sada.
// Flow: read a small JSON manifest over https -> compare versions -> download the app zip
// (with a real progress percentage) -> check size + SHA-256 against the manifest -> unpack and
// check the inner package.json version -> hand the verified folder to the update script, which
// swaps resources\app and reopens the program. The script that runs comes from the verified
// payload itself, so a new update flow reaches the PC with the update that introduces it.
// Nothing from the network is ever run before its hash and inner version match the manifest.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { spawnSync } = require('child_process');

const PRODUCT = 'sada';
const MANIFESTS = [
  'https://raw.githubusercontent.com/agencydesk-wm4u/wm4u-updates/main/sada.json',
  'https://cdn.jsdelivr.net/gh/agencydesk-wm4u/wm4u-updates@main/sada.json'
];
const ALLOWED = ['raw.githubusercontent.com', 'cdn.jsdelivr.net', 'objects.githubusercontent.com'];
const MAX_BYTES = 80 * 1024 * 1024;

function logPath() { return path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Sada-update.log'); }
function log(m) {
  try { fs.appendFileSync(logPath(), '[' + new Date().toISOString() + '] ' + m + '\n'); } catch (e) {}
}

function tmpRoot() { return path.join(os.tmpdir(), 'Sada-update'); }
function resultPath() { return path.join(tmpRoot(), 'result.json'); }

function hostOk(u) {
  try { const x = new URL(u); return x.protocol === 'https:' && ALLOWED.indexOf(x.hostname) >= 0; } catch (e) { return false; }
}

function fetchBuf(url, hops) {
  hops = hops || 0;
  return new Promise((resolve, reject) => {
    if (!hostOk(url)) return reject(new Error('عنوان التحديث مش مسموح'));
    if (hops > 4) return reject(new Error('تحويلات أكتر من المسموح'));
    const req = https.get(url, { headers: { 'User-Agent': 'Sada-Updater', 'Cache-Control': 'no-cache' }, timeout: 30000 }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        let next;
        try { next = new URL(res.headers.location, url).toString(); } catch (e) { return reject(new Error('تحويل غلط')); }
        return fetchBuf(next, hops + 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('رد السيرفر ' + res.statusCode)); }
      const chunks = []; let n = 0;
      res.on('data', c => { n += c.length; if (n > 1024 * 1024) { req.destroy(new Error('ملف النسخة أكبر من المسموح')); return; } chunks.push(c); });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('انتهى وقت الاتصال')));
    req.on('error', reject);
  });
}

function download(url, dest, hops, onBytes) {
  hops = hops || 0;
  return new Promise((resolve, reject) => {
    if (!hostOk(url)) return reject(new Error('عنوان التحميل مش مسموح'));
    if (hops > 4) return reject(new Error('تحويلات أكتر من المسموح'));
    const hash = crypto.createHash('sha256');
    let size = 0;
    const out = fs.createWriteStream(dest);
    const fail = e => { try { out.destroy(); } catch (x) {} try { fs.unlinkSync(dest); } catch (x) {} reject(e); };
    const req = https.get(url, { headers: { 'User-Agent': 'Sada-Updater', 'Cache-Control': 'no-cache' }, timeout: 60000 }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume(); try { out.destroy(); } catch (x) {}
        let next;
        try { next = new URL(res.headers.location, url).toString(); } catch (e) { return fail(new Error('تحويل غلط')); }
        return download(next, dest, hops + 1, onBytes).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return fail(new Error('رد السيرفر ' + res.statusCode)); }
      const total = Number(res.headers['content-length'] || 0);
      let lastTick = 0;
      res.on('data', c => {
        size += c.length;
        if (size > MAX_BYTES) { req.destroy(new Error('الملف أكبر من المسموح')); return; }
        hash.update(c);
        out.write(c);
        if (onBytes) {
          const now = Date.now();
          if (now - lastTick > 200) { lastTick = now; try { onBytes(size, total); } catch (e) {} }
        }
      });
      res.on('end', () => out.end(() => resolve({ size, sha256: hash.digest('hex') })));
      res.on('error', fail);
    });
    req.on('timeout', () => req.destroy(new Error('انتهى وقت التحميل')));
    req.on('error', fail);
  });
}

function vparts(v) { return String(v == null ? '' : v).trim().replace(/^v/i, '').split('.').map(x => parseInt(x, 10) || 0); }
function cmpVersion(a, b) {
  const A = vparts(a), B = vparts(b);
  for (let i = 0; i < 3; i++) { const d = (A[i] || 0) - (B[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

function validManifest(m) {
  if (!m || typeof m !== 'object') return 'بيانات النسخة مش موجودة';
  if (String(m.product || '') !== PRODUCT) return 'الملف مش بتاع البرنامج ده';
  if (!/^\d+\.\d+\.\d+$/.test(String(m.version || ''))) return 'رقم الإصدار غلط';
  if (!(Number(m.size) > 1000) || Number(m.size) > MAX_BYTES) return 'حجم الملف غلط';
  if (!/^[0-9a-f]{64}$/i.test(String(m.sha256 || ''))) return 'بصمة الملف ناقصة';
  if (!hostOk(String(m.url || ''))) return 'عنوان الملف مش مسموح';
  return '';
}

async function check(o) {
  o = o || {};
  const current = String(o.current || '0.0.0');
  let lastErr = '';
  for (const u of MANIFESTS) {
    try {
      const buf = await fetchBuf(u + (u.indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now());
      let m = null;
      try { m = JSON.parse(buf.toString('utf8')); } catch (e) { throw new Error('الملف مش JSON سليم'); }
      const bad = validManifest(m);
      if (bad) throw new Error(bad);
      const c = cmpVersion(m.version, current);
      log('manifest: ' + u + ' -> version ' + m.version + ' (current ' + current + ', available ' + (c > 0) + ')');
      return {
        ok: true, current, latest: String(m.version), available: c > 0,
        notes: String(m.notes || ''), published_at: String(m.published_at || ''),
        url: String(m.url), mirror: hostOk(String(m.mirror || '')) ? String(m.mirror) : '',
        size: Number(m.size), sha256: String(m.sha256).toLowerCase(), from: u,
        setup: hostOk(String(m.setup || '')) ? String(m.setup) : ''
      };
    } catch (e) { lastErr = String((e && e.message) || e); }
  }
  return { ok: false, current, error: lastErr || 'مش قادر أوصل لسيرفر التحديثات' };
}

function psq(s) { return "'" + String(s).replace(/'/g, "''") + "'"; }

function extractZip(zip, dest, custom) {
  if (custom) return custom(zip, dest);
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
    'Expand-Archive -LiteralPath ' + psq(zip) + ' -DestinationPath ' + psq(dest) + ' -Force'],
    { windowsHide: true, timeout: 240000 });
}

function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; } }
function cleanDir(d) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) {} }

// Download + verify + unpack check. Returns {ok, dir, script} where script is the update
// script that came inside the verified payload.
async function stage(info, customExtract, onProgress) {
  const say = (pct, label) => { try { if (onProgress) onProgress({ phase: 'download', pct, label }); } catch (e) {} };
  const dir = path.join(tmpRoot(), info.latest);
  cleanDir(dir);
  fs.mkdirSync(dir, { recursive: true });
  const zip = path.join(dir, 'app.zip');
  const urls = [info.url].concat(info.mirror ? [info.mirror] : []);
  let lastErr = '';
  let good = null;
  for (const u of urls) {
    try {
      log('payload: trying ' + u);
      const r = await download(u, zip, 0, (got, total) => {
        const denom = total > 0 ? total : info.size;
        const pct = denom ? Math.min(80, Math.round((got / denom) * 75)) : 5;
        say(pct, 'بينزّل النسخة ' + Math.round((got / 1024 / 1024) * 10) / 10 + ' من ' + Math.round((denom / 1024 / 1024) * 10) / 10 + ' ميجا');
      });
      if (r.size !== info.size) throw new Error('الحجم مش مطابق (' + r.size + ' بدل ' + info.size + ')');
      if (String(r.sha256).toLowerCase() !== info.sha256) throw new Error('البصمة مش مطابقة');
      good = r;
      log('payload: using ' + u + ' (' + r.size + ' bytes, sha ' + String(r.sha256).slice(0, 16) + ')');
      break;
    } catch (e) {
      lastErr = String((e && e.message) || e);
      log('download failed: ' + lastErr);
      try { fs.unlinkSync(zip); } catch (x) {}
    }
  }
  if (!good) { cleanDir(dir); return { ok: false, error: 'النزول فشل أو الملف مش سليم: ' + lastErr }; }
  log('downloaded ' + good.size + ' bytes, sha ok');

  say(82, 'بيتأكد من الملف');
  const vdir = path.join(dir, 'verify');
  const ex = extractZip(zip, vdir, customExtract);
  if (!ex || ex.status !== 0) { cleanDir(dir); return { ok: false, error: 'الملف اللي نزل مش زيب سليم.' }; }
  const pkg = readJson(path.join(vdir, 'package.json'));
  if (!pkg || String(pkg.version) !== info.latest) { cleanDir(dir); return { ok: false, error: 'رقم الإصدار جوه الملف مش مطابق للمانيفست.' }; }
  if (!fs.existsSync(path.join(vdir, 'main.js')) || !fs.existsSync(path.join(vdir, 'ui', 'index.html'))) {
    cleanDir(dir); return { ok: false, error: 'الملف ناقص (main.js أو ui/index.html).' };
  }
  // take the update script from the verified payload itself
  let script = '';
  const staged = path.join(vdir, 'updater', 'apply.ps1');
  if (fs.existsSync(staged)) {
    try { fs.copyFileSync(staged, path.join(dir, 'apply.ps1')); script = path.join(dir, 'apply.ps1'); } catch (e) { log('could not copy the payload script: ' + e.message); }
  }
  cleanDir(vdir);
  say(88, 'الملف سليم — بيجهّز التثبيت');
  return { ok: true, dir, zip, script };
}

async function apply(o) {
  o = o || {};
  const say = (phase, pct, label) => { try { if (o.onProgress) o.onProgress({ phase, pct, label }); } catch (e) {} };
  if (process.platform !== 'win32') return { ok: false, error: 'التحديث الذاتي بيشتغل على ويندوز بس.' };
  say('check', 2, 'بيدور على أحدث نسخة');
  const info = await check({ current: o.current });
  if (!info.ok) { log('check failed: ' + info.error); return { ok: false, error: info.error }; }
  log('manifest says ' + info.latest + ', current ' + info.current);
  if (!info.available && !o.force) return { ok: false, error: 'مفيش نسخة أحدث.' };

  const st = await stage(info, null, o.onProgress);
  if (!st.ok) { log('stage failed: ' + st.error); return st; }
  const dir = st.dir;

  let script = st.script;
  if (!script) {
    const p = path.join(__dirname, '..', 'updater', 'apply.ps1');
    if (fs.existsSync(p)) { try { fs.copyFileSync(p, path.join(dir, 'apply.ps1')); script = path.join(dir, 'apply.ps1'); } catch (e) {} }
  }
  if (!script) { cleanDir(dir); return { ok: false, error: 'ملف التحديث مش موجود في النسخة الجديدة.' }; }
  try { fs.unlinkSync(resultPath()); } catch (e) {}

  const installDir = path.dirname(process.execPath);
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script,
    '-SourceDir', dir, '-InstallDir', installDir, '-ResultPath', resultPath(), '-Version', info.latest,
    '-WaitPid', String(process.pid), '-LogPath', logPath()];
  say('prepare', 94, 'بيقفل البرنامج ويثبّت النسخة الجديدة');
  try {
    const { spawn } = require('child_process');
    const child = spawn('powershell.exe', args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    log('update script started: ' + script);
  } catch (e) {
    cleanDir(dir);
    log('could not start the update script: ' + e.message);
    return { ok: false, error: 'مش قادر أشغل خطوة التحديث: ' + String((e && e.message) || e) };
  }
  return { ok: true, version: info.latest, dir };
}

function lastResult() {
  try {
    const j = JSON.parse(fs.readFileSync(resultPath(), 'utf8'));
    try { fs.unlinkSync(resultPath()); } catch (e) {}
    return j;
  } catch (e) { return null; }
}

module.exports = { check, apply, lastResult, stage, cmpVersion, validManifest, PRODUCT, MANIFESTS, tmpRoot, resultPath, logPath, log };
