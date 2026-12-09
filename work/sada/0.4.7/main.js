const { app, BrowserWindow, ipcMain, session, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
app.setAppUserModelId('com.wemarketing4u.sada');
const licence = require('./licence');
const store = require('./core/store');
const { createEngine } = require('./core/engine');
const { postToGroup } = require('./core/poster');
const content = require('./core/content');
const finder = require('./core/finder');
const fbpages = require('./core/fbpages');
const updater = require('./core/updater');

let win = null;
function appVer() { try { return require('./package.json').version; } catch (e) { return app.getVersion(); } }
function busyReason() {
  try {
    const st = engine.status() || {};
    const s = String(st.state || '');
    if (s === 'running' || s === 'paused') return 'فيه عملية نشر شغالة أو متوقفة مؤقتاً. وقفها الأول وجرب تاني.';
  } catch (e) {}
  return '';
}
let loginWin = null;
const part = accId => 'persist:acc-' + accId;

// Is this account's own browser profile still signed in? Reads the cookie only; the
// program never types a password anywhere.
async function sessionState(accId) {
  try {
    const ses = session.fromPartition(part(accId));
    const c = await ses.cookies.get({ name: 'c_user' });
    return c && c.length ? 'in' : 'out';
  } catch (e) { return 'out'; }
}
function setAccSession(accId, state) {
  const d = store.get();
  const a = (d.accounts || []).find(x => x.id === accId);
  if (a) { a.sess = state; a.sessAt = Date.now(); store.save(d); }
  if (win && !win.isDestroyed()) win.webContents.send('acc:sess', { accountId: accId, state });
}
async function openLogin(accId, label) {
  if (loginWin && !loginWin.isDestroyed()) { loginWin.focus(); return { ok: true, reused: true }; }
  loginWin = new BrowserWindow({
    width: 1120, height: 840, title: 'تسجيل الدخول — ' + (label || ''),
    webPreferences: { partition: part(accId), contextIsolation: true, nodeIntegration: false }
  });
  const check = async () => {
    if (await sessionState(accId) === 'in') {
      setAccSession(accId, 'in');
      if (loginWin && !loginWin.isDestroyed()) loginWin.close();
    }
  };
  loginWin.webContents.on('did-navigate', check);
  loginWin.webContents.on('did-finish-load', check);
  loginWin.on('closed', async () => { loginWin = null; setAccSession(accId, await sessionState(accId)); });
  loginWin.loadURL('https://www.facebook.com/');
  return { ok: true };
}
let curRun = null;
// every engine event also lands in a run record so the report screen has real rows
function runLog(e) {
  store.logAdd(e);
  const d = store.get();
  d.runs = d.runs || [];
  if (e.kind === 'start') {
    curRun = { id: 'r' + Date.now().toString(36), startedAt: Date.now(), endedAt: 0, state: 'running',
      counters: { sent: 0, held: 0, failed: 0, skipped: 0 }, items: [], note: '' };
    d.runs.unshift(curRun); d.runs = d.runs.slice(0, 40);
  } else if (curRun && e.kind === 'post') {
    curRun.items.push({ accountId: e.accountId, groupId: e.groupId, group: e.group || '', result: e.result || '', error: e.error || '', ts: e.ts || Date.now() });
  } else if (curRun && e.kind === 'signedout') {
    curRun.note = 'الأكونت خرج من الحساب، الدورة وقفت هنا.';
  } else if (curRun && (e.kind === 'finish' || e.kind === 'stop')) {
    curRun.state = e.kind === 'finish' ? 'done' : 'stopped';
    curRun.endedAt = Date.now();
    curRun.counters = e.counters || curRun.counters;
  }
  store.save(d);
}
const engine = createEngine({
  getData: () => store.get(),
  saveData: d => store.save(d),
  log: e => runLog(e),
  post: async (item) => {
    const d = store.get();
    if ((d.settings || {}).dryRun) { const dd = store.get(); content.advance(dd); store.save(dd); return { ok: true, dry: true }; }
    const state = await sessionState(item.accountId);
    setAccSession(item.accountId, state);
    if (state !== 'in') {
      const a = (d.accounts || []).find(x => x.id === item.accountId) || {};
      return { ok: false, signedOut: true, error: 'الأكونت «' + (a.label || item.accountId) + '» خرج من الحساب. سجّل الدخول من تبويب الأكونتات وبعدين اضغط كمّل.' };
    }
    const g = (d.groups || []).find(x => x.id === item.groupId) || (item.groupUrl ? { id: item.groupId, name: item.groupName, url: item.groupUrl } : {});
    if (!g.url) return { ok: false, hold: false, error: 'الجروب «' + (g.name || item.groupId) + '» ملوش لينك، فمش هينفع ينشر فيه.' };
    const c = content.pick(d);
    if (!c) return { ok: false, hold: false, error: 'مفيش بوست. اكتب نص أو حط لينك أو ملف في تبويب النشر الأول.' };
    if (!c.media && !c.link && c.text.length < 5) return { ok: false, hold: false, error: 'نص البوست رقم ' + (c.index + 1) + ' قصير. اكتب ٥ حروف على الأقل أو ضيف لينك أو ملف.' };
    if (c.media && !fs.existsSync(c.media.path)) return { ok: false, hold: false, error: 'الملف بتاع البوست رقم ' + (c.index + 1) + ' اتمسح أو اتنقل. اختاره تاني.' };
    const w = new BrowserWindow({
      width: 1200, height: 900, title: 'نشر — ' + (g.name || ''),
      webPreferences: { partition: part(item.accountId), contextIsolation: true, nodeIntegration: false }
    });
    try {
      await fbpages.clearActing(w);
      const r = await postToGroup({ win: w, url: g.url, text: c.text, link: c.link, media: c.media, timeoutMs: 45000, log: runLog });
      runLog({ kind: 'content', n: c.index + 1, of: c.of, ok: !!r.ok });
      if (r.ok || r.held) { const dd = store.get(); content.advance(dd); store.save(dd); }   // next post uses the next text
      return r;
    } finally { try { if (!w.isDestroyed()) w.destroy(); } catch (e) {} }
  }
});
let ticker = null;
function create() {
  win = new BrowserWindow({
    width: 1366, height: 768, minWidth: 1100, minHeight: 660,
    frame: false, backgroundColor: '#0A0B0D', show: false, icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.once('ready-to-show', () => win.show());
}

app.whenReady().then(async () => {
  updater.log('app started, version ' + appVer() + ', pid ' + process.pid + ', app dir ' + __dirname + ', exe ' + process.execPath);
  await licence.init();
  ipcMain.handle('lic:get', () => licence.get());
  ipcMain.handle('lic:activate', (_e, k) => licence.activate(k));
  ipcMain.handle('lic:refresh', () => licence.refresh());
  ipcMain.handle('win:min', () => win.minimize());
  ipcMain.handle('win:max', () => (win.isMaximized() ? win.unmaximize() : win.maximize()));
  ipcMain.handle('win:close', () => win.close());
  ipcMain.handle('data:get', () => store.get());
  ipcMain.handle('data:save', (_e, d) => {
    // the renderer never owns the run history or the log; keep the copies main has written
    const cur = store.get();
    d.runs = cur.runs || [];
    d.log = cur.log || [];
    d.contentCursor = cur.contentCursor || 0;
    return store.save(d);
  });
  ipcMain.handle('media:pick', async (_e, kind) => {
    const { dialog } = require('electron');
    const filters = kind === 'file' ? [{ name: 'ملفات', extensions: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'zip'] }]
      : [{ name: 'صور وفيديو', extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'mp4', 'mov', 'm4v', 'mkv', 'avi', 'webm'] }];
    const res = await dialog.showOpenDialog(win, { title: kind === 'file' ? 'اختار ملف' : 'اختار صورة أو فيديو', properties: ['openFile'], filters });
    if (res.canceled || !res.filePaths[0]) return null;
    const src = res.filePaths[0];
    const dir = path.join(app.getPath('userData'), 'media'); fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, Date.now() + '-' + path.basename(src).replace(/[^\w.\-\u0600-\u06FF]+/g, '_'));
    fs.copyFileSync(src, dest);   // keep our own copy so moving the original does not break the run
    const size = fs.statSync(dest).size;
    return { path: dest, name: path.basename(src), size, kind: kind === 'file' ? 'file' : content.kindOf(src) };
  });
  ipcMain.handle('groups:stats', () => {
    const d = store.get();
    const gr = require('./core/groups');
    const rows = Object.keys(d.groupStats || {}).map(id => {
      const g = (d.groups || []).find(x => x.id === id) || {};
      return Object.assign({ id, name: g.name || id }, d.groupStats[id], { skip: gr.skipReason(d, id) });
    }).sort((a, b) => (b.ts || 0) - (a.ts || 0));
    return { summary: gr.summary(d), rows };
  });
  ipcMain.handle('finder:search', async (_e, payload) => {
    const d = store.get();
    const accountId = String((payload && payload.accountId) || '');
    const keyword = String((payload && payload.keyword) || '').trim();
    if (keyword.length < 2) return { ok: false, rows: [], error: 'اكتب كلمة أكتر من حرفين.' };
    const acc = (d.accounts || []).find(x => x.id === accountId);
    if (!acc) return { ok: false, rows: [], error: 'اختار أكونت الأول، البحث بيمشي بجلسة الأكونت.' };
    const state = await sessionState(accountId);
    setAccSession(accountId, state);
    if (state !== 'in') return { ok: false, rows: [], signedOut: true, error: 'الأكونت «' + (acc.label || accountId) + '» مش متصل بفيسبوك. سجّل الدخول من تبويب الأكونتات الأول.' };
    // The search runs as the page the user picked for this account, not as the account itself.
    const page = (payload && payload.page && payload.page.id) ? payload.page : null;
    const w = new BrowserWindow({
      width: 1120, height: 860, show: false, title: 'بحث الجروبات — ' + keyword,
      webPreferences: { partition: part(accountId), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
    });
    try {
      let pageId = '';
      if (page) {
        pageId = await fbpages.resolvePageId(w, page);
        if (!pageId) return { ok: false, rows: [], error: 'مقدرتش أعرف رقم الصفحة «' + (page.name || '') + '» من فيسبوك. افتح الصفحة مرة وجرّب تاني.' };
        try {
          await w.webContents.session.cookies.set({ url: 'https://www.facebook.com', name: 'i_user', value: pageId, domain: '.facebook.com', path: '/', secure: true, httpOnly: false });
        } catch (e) {
          return { ok: false, rows: [], error: 'مقدرتش أبدّل لهوية الصفحة: ' + String((e && e.message) || e) };
        }
      } else {
        await fbpages.clearActing(w);
      }
      const r = await finder.searchGroups({ win: w, keyword, pageId });
      if (page && r && r.ok) {
        const acting = await w.webContents.executeJavaScript('document.documentElement.innerHTML').then(fbpages.parseActingId).catch(() => '');
        if (acting && acting !== pageId) {
          return { ok: false, rows: [], notSwitched: true, error: 'فيسبوك ما بدّلش لهوية الصفحة «' + (page.name || '') + '». مش هعرض نتايج الأكونت بدالها.' };
        }
      }
      return Object.assign({ accountId, keyword, pageId }, r);
    } catch (e) {
      return { ok: false, rows: [], error: String(e && e.message || e) };
    } finally {
      try { await fbpages.clearActing(w); } catch (e) {}
      try { if (!w.isDestroyed()) w.destroy(); } catch (e) {}
    }
  });
  ipcMain.handle('fb:fetch', async (_e, payload) => {
    const accountId = String((payload && payload.accountId) || '');
    const kind = (payload && payload.kind) === 'groups' ? 'groups' : 'pages';
    const pageArg = (payload && payload.page && payload.page.id) ? { id: String(payload.page.id), name: String(payload.page.name || ''), url: String(payload.page.url || ''), numId: String(payload.page.numId || ''), kind: payload.page.kind === 'profile' ? 'profile' : 'page' } : null;
    if (kind === 'groups' && !pageArg) return { ok: false, rows: [], error: 'اختار الصفحة الأول. الجروبات بتتجلب لكل صفحة لوحدها.' };
    const d = store.get();
    const acc = (d.accounts || []).find(x => x.id === accountId);
    if (!acc) return { ok: false, rows: [], error: 'اختار أكونت محفوظ الأول.' };
    const state = await sessionState(accountId);
    setAccSession(accountId, state);
    if (state !== 'in') return { ok: false, rows: [], signedOut: true, error: 'الأكونت مش متصل بفيسبوك. سجّل الدخول بالزرار اللي تحت الأول.' };
    // A hidden window does not load lazy lists (Facebook waits for the items to be visible), so the
    // window is shown without taking focus, and throttling is off so the page keeps loading in the background.
    const w = new BrowserWindow({ width: 1120, height: 860, show: false, title: 'قراءة من فيسبوك — سيبها لحد ما تخلص، هتقفل لوحدها بعد النتيجة',
      webPreferences: { partition: part(accountId), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    try { w.showInactive(); } catch (e) {}
    await fbpages.clearActing(w);   // never carry a page identity into an account-level read
    const onProgress = p => { try { if (win && !win.isDestroyed()) win.webContents.send('fb:progress', Object.assign({ accountId, kind }, p)); } catch (e) {} };
    try { return await (kind === 'groups' ? fbpages.fetchGroups(w, { onProgress, page: pageArg }) : fbpages.fetchPages(w, { onProgress })); }
    catch (e) { return { ok: false, rows: [], error: String((e && e.message) || e) }; }
    finally { try { if (!w.isDestroyed()) w.destroy(); } catch (e) {} }
  });
  ipcMain.handle('upd:check', () => updater.check({ current: appVer() }));
  // One automatic cycle: check -> download with a real percentage -> verify -> hand over ->
  // the app closes itself -> the script swaps the app folder -> the program reopens.
  // The update is a download link plus the program folder: nothing on disk is replaced from here.
  ipcMain.handle('upd:openDownload', (_e, url) => {
    const u = String(url || '');
    if (!/^https:\/\/(raw\.githubusercontent\.com|cdn\.jsdelivr\.net|fastly\.jsdelivr\.net|gcore\.jsdelivr\.net|github\.com|objects\.githubusercontent\.com)\//.test(u)) {
      updater.log('download link refused: ' + u);
      return { ok: false, error: 'رابط التحميل مش من مصدر مسموح.' };
    }
    updater.log('opening the download link: ' + u);
    try { shell.openExternal(u); return { ok: true, url: u }; } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  });
  ipcMain.handle('upd:openFolder', () => {
    const d = path.dirname(process.execPath);
    updater.log('opening the program folder: ' + d);
    try { shell.openPath(d); return { ok: true, dir: d }; } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  });
  ipcMain.handle('upd:last', () => {
    const r = updater.lastResult();
    if (!r) return r;
    const running = appVer();
    const mismatch = !!(r.ok && String(r.version || '') && String(r.version) !== running);
    if (mismatch) {
      updater.log('MISMATCH: the update script reported ' + r.version + ' but this window is running ' + running
        + ' from ' + __dirname + ' (exe ' + process.execPath + ')');
    }
    return Object.assign({}, r, { running, mismatch });
  });
  ipcMain.handle('upd:log', () => { try { const t = fs.readFileSync(updater.logPath(), 'utf8'); return t.slice(-8000); } catch (e) { return ''; } });
  ipcMain.handle('app:version', () => { try { return require('./package.json').version; } catch (e) { return app.getVersion(); } });
  ipcMain.handle('run:start', () => engine.start());
  ipcMain.handle('run:pause', () => engine.pause());
  ipcMain.handle('run:resume', () => engine.resume());
  ipcMain.handle('run:stop', () => engine.stop());
  ipcMain.handle('run:reset', () => engine.reset());
  ipcMain.handle('run:status', () => engine.status());
  ipcMain.handle('report:runs', () => {
    const d = store.get();
    return (d.runs || []).map(r => Object.assign({}, r, {
      items: (r.items || []).map(it => {
        const a = (d.accounts || []).find(x => x.id === it.accountId) || {};
        return Object.assign({}, it, { accountLabel: a.label || it.accountId, page: a.page || '' });
      })
    }));
  });
  ipcMain.handle('report:image', async () => {
    const img = await win.webContents.capturePage();
    const { dialog } = require('electron');
    const res = await dialog.showSaveDialog(win, { title: 'حفظ صورة التقرير', defaultPath: 'sada-report.png', filters: [{ name: 'PNG', extensions: ['png'] }] });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    require('fs').writeFileSync(res.filePath, img.toPNG());
    return { ok: true, path: res.filePath };
  });
  ipcMain.handle('report:export', async (_e, runId) => {
    const d = store.get();
    const r = (d.runs || []).find(x => x.id === runId); if (!r) return { ok: false, error: 'مفيش دورة بالرقم ده.' };
    const rows = [['الأكونت', 'الصفحة', 'الجروب', 'النتيجة', 'الوقت', 'ملاحظة']];
    (r.items || []).forEach(it => {
      const a = (d.accounts || []).find(x => x.id === it.accountId) || {};
      rows.push([a.label || it.accountId, a.page || '', it.group, it.result, new Date(it.ts).toLocaleString('ar-EG'), it.error || '']);
    });
    const csv = '\ufeff' + rows.map(row => row.map(c => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"').join(',')).join('\r\n');
    const { dialog } = require('electron');
    const res = await dialog.showSaveDialog(win, { title: 'تصدير التقرير', defaultPath: 'sada-report-' + runId + '.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    require('fs').writeFileSync(res.filePath, csv, 'utf8');
    return { ok: true, path: res.filePath };
  });
  ipcMain.handle('finder:export', async (_e, payload) => {
    const rows = (payload && Array.isArray(payload.rows)) ? payload.rows : [];
    if (!rows.length) return { ok: false, error: 'مفيش نتايج تتصدّر.' };
    const openTxt = r => r.open === 'open' ? 'مفتوح' : r.open === 'closed' ? 'محتاج موافقة' : 'مش معروف';
    const out = [['الجروب', 'عدد الأعضاء', 'النشر', 'الرابط']];
    rows.forEach(r => out.push([r.name || '', r.members == null ? '' : String(r.members), openTxt(r), r.url || '']));
    const csv = '\ufeff' + out.map(row => row.map(c => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"').join(',')).join('\r\n');
    const kw = String((payload && payload.keyword) || '').replace(/[\\/:*?"<>|]/g, '-').slice(0, 40) || 'search';
    const { dialog } = require('electron');
    const res = await dialog.showSaveDialog(win, { title: 'تصدير نتايج البحث', defaultPath: 'sada-groups-' + kw + '.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    require('fs').writeFileSync(res.filePath, csv, 'utf8');
    return { ok: true, path: res.filePath, count: rows.length };
  });
  ipcMain.handle('acc:check', async (_e, id) => { const st = await sessionState(id); setAccSession(id, st); return { state: st }; });
  ipcMain.handle('acc:login', async (_e, id) => { const a = (store.get().accounts || []).find(x => x.id === id) || {}; return openLogin(id, a.label); });
  ipcMain.handle('run:plan', () => { const q = engine.plan(); return q.length ? q : require('./core/engine').plan(store.get()); });
  ticker = setInterval(async () => {
    const st = engine.status();
    if (st.state === 'running' || st.state === 'paused') {
      const next = await engine.tick();
      if (win && !win.isDestroyed()) win.webContents.send('run:status', next);
    }
  }, 5000);
  create();
});
app.on('window-all-closed', () => { if (ticker) clearInterval(ticker); app.quit(); });
