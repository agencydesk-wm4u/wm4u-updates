const $ = s => document.querySelector(s);
const el = (t, c, txt) => { const n = document.createElement(t); if (c) n.className = c; if (txt != null) n.textContent = txt; return n; };
const msg = (sel, t, k) => { const n = $(sel); if (!n) return; n.textContent = t || ''; n.className = 'msg' + (k ? ' ' + k : ''); };
const S = { data: null, lic: null, acc: null, sec: 'run', found: [] };

async function boot() {
  S.lic = await window.api.lic.get();
  if (!S.lic || !S.lic.licensed) { $('#lock').classList.remove('hide'); $('#app').classList.add('hide'); if (S.lic && S.lic.error) msg('#lic-msg', S.lic.error, 'err'); if (S.lic && S.lic.key) $('#lic-key').value = S.lic.key; }
  else { $('#lock').classList.add('hide'); $('#app').classList.remove('hide'); await loadData(); }
  $('#lic-go').addEventListener('click', async () => {
    const k = $('#lic-key').value.trim();
    if (!k) return msg('#lic-msg', 'اكتب المفتاح الأول.', 'err');
    msg('#lic-msg', 'بيفعّل...');
    const r = await window.api.lic.activate(k);
    if (r && r.ok) { S.lic = await window.api.lic.get(); $('#lock').classList.add('hide'); $('#app').classList.remove('hide'); await loadData(); }
    else msg('#lic-msg', (r && r.error) || 'المفتاح مش مظبوط.', 'err');
  });
  $('#lic-key').addEventListener('keydown', e => { if (e.key === 'Enter') $('#lic-go').click(); });
  window.api.win && $('#wmin') && ($('#wmin').onclick = () => window.api.win.min(), $('#wmax').onclick = () => window.api.win.max(), $('#wclose').onclick = () => window.api.win.close());
}
async function loadData() {
  S.data = await window.api.data.get();
  S.data.accounts = S.data.accounts || []; S.data.groups = S.data.groups || [];
  // groups saved before 0.3.7 were read from the ACCOUNT, not the page: drop them so they are re-read per page
  S.data.accounts.forEach(a => (a.pages || []).forEach(p => { if ((p.groups || []).length && p.groupsSrc !== 'page') { p.groups = []; p.migrated = true; } }));
  renderAll();
}
function save() { return window.api.data.save(S.data); }
function nav(sec) {
  S.sec = sec;
  if (sec === 'report') renderReport();
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.dataset.sec === sec));
  document.querySelectorAll('.sect').forEach(s => s.classList.toggle('on', s.id === 'sec-' + sec));
}
document.addEventListener('click', e => { const a = e.target.closest('#nav a'); if (a) { e.preventDefault(); nav(a.dataset.sec); } });

function renderAll() { renderAccounts(); renderGroups(); renderRun(); renderPages(); }
/* ---------- pages + groups per account ---------- */
const AR_N = n => String(n).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
function curAcc() { return S.data.accounts.find(x => x.id === S.acc) || null; }
function pagesLine(a) {
  const ps = (a.pages || []).filter(p => p.selected);
  if (!(a.pages || []).length) return a.page ? a.page + ' (يدوي)' : 'لسه مجلبتش الصفحات';
  const posts = ps.reduce((n, p) => n + (p.groups || []).filter(g => g.selected).reduce((m, g) => m + (Number(g.posts) || 1), 0), 0);
  return ps.length + ' صفحة · ' + posts + ' بوست في الدورة';
}
function openState(g) { return g.open === 'closed' ? 'محتاج موافقة' : g.open === 'open' ? 'مفتوح' : ''; }
if (window.api.fb && window.api.fb.onProgress) window.api.fb.onProgress(p => {
  if (p.phase) { const a0 = curAcc(); const s0 = a0 && (a0.pages || []).find(x => x.selected && x.fetching); if (s0 && $('#pm-' + s0.id)) $('#pm-' + s0.id).textContent = p.phase; return; }
  const t = 'قرأت ' + p.found + ' ' + (p.kind === 'groups' ? 'جروب' : 'صفحة') + ' · جولة ' + p.rounds + '…';
  const a = curAcc(); const sel = a && (a.pages || []).find(x => x.selected && x.fetching);
  if (p.kind === 'groups' && sel && $('#pm-' + sel.id)) { $('#pm-' + sel.id).textContent = t; }
  else if (p.kind === 'pages') msg('#a-msg', t);
});
function renderPages() {
  const list = $('#p-list'); if (!list) return;
  const a = curAcc(); list.innerHTML = '';
  $('#p-fetch').disabled = !a;
  if (!a) { $('#p-count').textContent = '٠'; $('#p-sum').textContent = ''; list.appendChild(el('div', 'd', 'احفظ الأكونت الأول وسجّل دخوله، وبعدها اجلب الصفحات.')); return; }
  a.pages = a.pages || [];
  $('#p-count').textContent = a.pages.length + ' صفحة';
  if (!a.pages.length) list.appendChild(el('div', 'd', a.page ? 'الصفحة المحفوظة قبل كده: ' + a.page + '. اجلب الصفحات من فيسبوك عشان تختار.' : 'مفيش صفحات لسه.'));
  a.pages.forEach(p => {
    normPage(p);
    const card = el('div', 'pcard' + (p.selected ? ' on' : ''));
    const row = el('label', 'prow');
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!p.selected;
    cb.onchange = async () => { p.selected = cb.checked; await save(); renderPages(); renderAccounts(); };
    row.appendChild(cb); row.appendChild(el('span', 'pn', p.name));
    if (p.kind === 'profile') row.appendChild(el('span', 'tag', 'بروفايل شخصي'));
    const n = (p.groups || []).filter(g => g.selected).length;
    row.appendChild(el('span', 'chip', p.selected ? n + ' جروب' : 'مش هتنشر'));
    card.appendChild(row);
    if (p.selected) card.appendChild(pageBody(a, p));
    list.appendChild(card);
  });
  const sel = a.pages.filter(p => p.selected);
  const gs = sel.reduce((n, p) => n + (p.groups || []).filter(g => g.selected).length, 0);
  const posts = sel.reduce((n, p) => n + (p.groups || []).filter(g => g.selected).reduce((m, g) => m + (Number(g.posts) || 1), 0), 0);
  $('#p-sum').textContent = sel.length ? 'الدورة: ' + sel.length + ' صفحة، ' + gs + ' جروب، ' + posts + ' بوست.' : '';
}
// pages saved by older versions have no kind; a name like "صورة ملف X الشخصي" is the account's own profile
function normPage(p) {
  if (!p.kind) { const m = /^\s*صورة ملف\s+(.+?)\s+الشخصي\s*$/.exec(p.name || ''); if (m) { p.kind = 'profile'; p.name = m[1]; } else if (/^Profile picture of /i.test(p.name || '')) { p.kind = 'profile'; p.name = p.name.replace(/^Profile picture of /i, ''); } }
  return p;
}
function pageBody(a, p) {
  const body = el('div', 'pbody');
  p.groups = p.groups || [];
  const tool = el('div', 'gtool');
  const fetchBtn = el('button', 'btn', p.groups.length ? 'حدّث الجروبات من فيسبوك' : 'اجلب الجروبات');
  fetchBtn.onclick = () => fetchGroupsFor(a, p, fetchBtn);
  tool.appendChild(fetchBtn);
  if (p.groups.length) {
    const all = el('button', 'btn', 'تحديد المفتوح'); all.onclick = async () => { p.groups.forEach(g => { if (g.open !== 'closed') g.selected = true; }); await save(); renderPages(); renderAccounts(); };
    const none = el('button', 'btn', 'إلغاء الكل'); none.onclick = async () => { p.groups.forEach(g => { g.selected = false; }); await save(); renderPages(); renderAccounts(); };
    const num = el('input', 'inp mini'); num.type = 'number'; num.min = 1; num.max = 20; num.value = 1; num.style.width = '60px';
    const setAll = el('button', 'btn', 'ضبط بوستات المحدد'); setAll.onclick = async () => { const v = Math.max(1, Math.min(20, Number(num.value) || 1)); p.groups.forEach(g => { if (g.selected) g.posts = v; }); await save(); renderPages(); renderAccounts(); };
    tool.appendChild(all); tool.appendChild(none); tool.appendChild(el('span', null, 'كل جروب محدد:')); tool.appendChild(num); tool.appendChild(setAll);
  }
  body.appendChild(tool);
  normPage(p);
  body.appendChild(el('div', 'hintline', p.kind === 'profile' ? 'جروبات البروفايل الشخصي «' + (p.name || '') + '» (بحساب الأكونت نفسه، ده مش صفحة)' : 'جروبات الصفحة «' + (p.name || '') + '» (بهوية الصفحة، مش الأكونت)'));
  const msgBox = el('div', 'msg' + (p.lastError ? ' err' : '')); msgBox.id = 'pm-' + p.id; if (p.lastError) msgBox.textContent = p.lastError; body.appendChild(msgBox);
  if (p.groups.length) {
    const sc = el('div', 'gscroll'); const t = el('table', 'gtbl');
    p.groups.forEach(g => {
      const tr = el('tr', g.selected ? '' : 'off');
      const c1 = el('td'); const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!g.selected;
      cb.onchange = async () => { g.selected = cb.checked; if (g.selected && !g.posts) g.posts = 1; await save(); renderPages(); renderAccounts(); };
      c1.appendChild(cb); tr.appendChild(c1);
      tr.appendChild(el('td', null, g.name));
      const st = (S.data.groupStats || {})[g.id];
      const note = st && st.held > 0 ? 'رفض قبل كده' : openState(g);
      tr.appendChild(el('td', null, note));
      const c2 = el('td', 'cnt'); const n = el('input', 'inp mini'); n.type = 'number'; n.min = 1; n.max = 20; n.value = g.posts || 1; n.disabled = !g.selected; n.title = 'عدد البوستات في الدورة';
      n.onchange = async () => { g.posts = Math.max(1, Math.min(20, Number(n.value) || 1)); n.value = g.posts; await save(); renderPages(); renderAccounts(); };
      c2.appendChild(n); c2.appendChild(el('span', null, ' بوست')); tr.appendChild(c2);
      t.appendChild(tr);
    });
    sc.appendChild(t); body.appendChild(sc);
  }
  return body;
}
async function fetchGroupsFor(a, p, btn) {
  const m = $('#pm-' + p.id); if (btn) btn.disabled = true; p.fetching = true;
  if (m) { m.textContent = 'بيقرا الجروبات من فيسبوك… ممكن ياخد نص دقيقة.'; m.className = 'msg'; }
  const r = await window.api.fb.fetch(a.id, 'groups', { id: p.id, name: p.name, url: p.url, numId: p.numId, kind: p.kind }); p.fetching = false;
  if (!r || !r.ok) { p.lastError = (r && r.error) || 'الجلب ماحصلش.'; save(); if (btn) btn.disabled = false; if (m) { m.textContent = (r && r.error) || 'الجلب ماحصلش.'; m.className = 'msg err'; } return; }
  p.lastError = '';
  const old = {}; (p.groups || []).forEach(g => { old[g.id] = g; });
  p.groups = (r.rows || []).map(g => Object.assign({ selected: false, posts: 1 }, old[g.id] || {}, { id: g.id, name: g.name, url: g.url, open: g.open }));
  p.groupsAt = Date.now(); p.groupsSrc = 'page'; if (r.pageId) p.numId = r.pageId;
  await save(); renderPages(); renderAccounts();
  const m2 = $('#pm-' + p.id); if (m2) { m2.textContent = r.error || ('اتجلب ' + p.groups.length + ' جروب بعد ' + ((r.rounds && r.rounds.rounds) || 0) + ' سكرول (' + ((r.rounds && r.rounds.stoppedBecause) || '') + '). حدد اللي عايزه.'); m2.className = 'msg ' + (r.error ? 'err' : 'ok'); }
}
$('#p-fetch').onclick = async () => {
  const a = curAcc(); if (!a) return msg('#a-msg', 'احفظ الأكونت الأول.', 'err');
  const b = $('#p-fetch'); b.disabled = true; msg('#a-msg', 'بيقرا الصفحات من فيسبوك…');
  const r = await window.api.fb.fetch(a.id, 'pages'); b.disabled = false;
  if (!r || !r.ok) return msg('#a-msg', (r && r.error) || 'الجلب ماحصلش.', 'err');
  const old = {}; (a.pages || []).forEach(p => { old[p.id] = p; });
  a.pages = (r.rows || []).map(p => Object.assign({ selected: false, groups: [] }, old[p.id] || {}, { id: p.id, name: p.name, url: p.url, kind: p.kind }));
  const only = a.pages.length === 1;
  if (only) a.pages[0].selected = true;       // a single page: no extra step, go straight to its groups
  await save(); renderPages(); renderAccounts();
  msg('#a-msg', r.error || ('اتجلب ' + a.pages.length + ' صفحة.'), r.error ? 'err' : 'ok');
  if (only && !a.pages[0].groups.length) fetchGroupsFor(a, a.pages[0], null);
};
/* ---------- accounts ---------- */
function renderAccounts() {
  const list = $('#alist'); list.innerHTML = '';
  if (!S.data.accounts.length) list.appendChild(el('div', 'd', 'مفيش أكونتات لسه. اضغط أكونت جديد.'));
  S.data.accounts.forEach(a => {
    const it = el('div', 'item' + (S.acc === a.id ? ' on' : ''));
    const n = el('div', 'n'); n.appendChild(el('span', null, a.label || 'أكونت'));
    n.appendChild(el('span', 'tag', a.active ? 'شغال' : 'متوقف'));
    it.appendChild(n);
    it.appendChild(el('div', 'd', pagesLine(a) + ' · ' + (a.sess === 'in' ? 'الحساب متصل' : a.sess === 'out' ? 'الحساب مش متصل' : 'الحساب مش متأكد')));
    it.onclick = () => { S.acc = a.id; fillAccount(a); renderAccounts(); };
    list.appendChild(it);
  });
  const banner = $('#run-banner');
  const dry = !!((S.data && S.data.settings) || {}).dryRun;
  if (banner) {
    // one source for everything: the account's saved session state (the same cookie check the engine uses)
    const act = S.data.accounts.filter(a => a.active !== false && a.active !== 0);
    const live = act.filter(a => a.sess === 'in').length, out = act.filter(a => a.sess === 'out');
    banner.textContent = !S.data.accounts.length
      ? 'ابدأ بضيف أكونت وجروبه من تبويب الأكونتات والجروبات.'
      : (dry
        ? 'تشغيل تجريبي شغال: مفيش أي نشر فعلي على فيسبوك. شيل علامة «تشغيل تجريبي» عشان ينشر فعلًا.'
        : (live
          ? 'جاهز للنشر الفعلي. أكونتات متصلة: ' + live + (out.length ? ' · مش متصلة: ' + out.map(a => a.label).join('، ') : '') + '.'
          : 'مفيش أكونت متصل بفيسبوك. سجّل الدخول من تبويب الأكونتات.'));
  }
}
function fillAccount(a) {
  $('#a-title').textContent = a ? 'تعديل: ' + (a.label || 'أكونت') : 'أكونت جديد';
  $('#a-label').value = a ? (a.label || '') : '';
  renderPages();
  $('#a-active').value = String(a ? (a.active ? 1 : 0) : 1);
  if ($('#a-sess')) { const st = a && a.sess; $('#a-sess').textContent = st === 'in' ? 'متصل' : st === 'out' ? 'مش متصل' : 'مش متأكد'; $('#a-sess').style.color = st === 'in' ? 'var(--c75)' : st === 'out' ? 'var(--c76)' : 'var(--c8)'; }
}
$('#a-new').onclick = () => { S.acc = null; fillAccount(null); renderAccounts(); msg('#a-msg', ''); };
$('#a-save').onclick = async () => {
  const label = $('#a-label').value.trim();
  if (!label) return msg('#a-msg', 'اكتب اسم يبان لك.', 'err');
  const rec = { label, active: $('#a-active').value === '1' };
  if (S.acc) { const a = S.data.accounts.find(x => x.id === S.acc); Object.assign(a, rec); }
  else { S.acc = 'a' + Date.now().toString(36); S.data.accounts.push(Object.assign({ id: S.acc, created: Date.now(), pages: [] }, rec)); }
  await save(); renderAll(); msg('#a-msg', 'اتحفظ.', 'ok');
};
if (window.api.acc) {
  const refresh = async (id) => {
    const r = await window.api.acc.check(id);
    const a = S.data.accounts.find(x => x.id === id);
    if (a) { a.sess = r.state; a.sessAt = Date.now(); await save(); }
    fillAccount(a); renderAccounts(); return r.state;
  };
  $('#a-login').onclick = async () => {
    if (!S.acc) return msg('#a-msg', 'اختار أكونت الأول.', 'err');
    const r = await window.api.acc.login(S.acc);
    if (r && r.ok) msg('#a-msg', 'نافذة فيسبوك اتفتحت. سجّل الدخول بنفسك، وأول ما تدخل هيتحفظ لوحده.');
    else msg('#a-msg', (r && r.error) || 'مش قادر أفتح النافذة.', 'err');
  };
  $('#a-check').onclick = async () => {
    if (!S.acc) return msg('#a-msg', 'اختار أكونت الأول.', 'err');
    const st = await refresh(S.acc);
    msg('#a-msg', st === 'in' ? 'الجلسة شغالة.' : 'الجلسة مش شغالة — سجّل الدخول من الزرار اللي جانبها.', st === 'in' ? 'ok' : 'err');
  };
  window.api.acc.onSess(async p => { const a = S.data.accounts.find(x => x.id === p.accountId); if (a) { a.sess = p.state; a.sessAt = Date.now(); await save(); renderAll(); } });
}
$('#a-del').onclick = async () => {
  if (!S.acc) return msg('#a-msg', 'اختار أكونت الأول.', 'err');
  S.data.accounts = S.data.accounts.filter(x => x.id !== S.acc); S.acc = null; fillAccount(null);
  await save(); renderAll(); msg('#a-msg', 'اتحذف.', 'ok');
};
/* ---------- groups ---------- */
function renderGroups() {
  const q = ($('#g-find').value || '').trim();
  const all = S.data.groups;
  const rows = q ? all.filter(g => (g.name + ' ' + (g.url || '')).includes(q)) : all;
  const tb = $('#gtb'); tb.innerHTML = '';
  if (!rows.length) { const tr = el('tr'); const td = el('td', 'd', all.length ? 'مفيش جروب فيه الكلمة دي.' : 'مفيش جروبات لسه.'); td.colSpan = 4; tr.appendChild(td); tb.appendChild(tr); }
  rows.slice(0, 300).forEach(g => {
    const tr = el('tr');
    tr.appendChild(el('td', null, g.name));
    const u = el('td'); const a = el('a', null, g.url || '—'); a.href = g.url || '#'; a.style.color = 'var(--c91)'; a.style.textDecoration = 'none'; u.appendChild(a); tr.appendChild(u);
    tr.appendChild(el('td', null, g.open === false ? 'مقفول' : g.open === true ? 'مفتوح' : 'مش معروف'));
    const td = el('td'); const b = el('button', 'mini', 'حذف');
    b.onclick = async () => { S.data.groups = S.data.groups.filter(x => x.id !== g.id); await save(); renderGroups(); };
    td.appendChild(b); tr.appendChild(td); tb.appendChild(tr);
  });
  $('#g-count').textContent = all.length + ' جروب';
  $('#g-found').textContent = rows.length + ' نتيجة';
}
$('#g-find').addEventListener('input', renderGroups);
// prompt() does not exist in Electron, so the two questions are asked in a small form
// that opens under the button. Nothing is saved until «حفظ» is pressed.
$('#g-add').onclick = () => {
  if ($('#g-add-form')) { $('#g-add-form').remove(); return; }
  const form = document.createElement('div');
  form.id = 'g-add-form';
  form.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0;padding:8px;border:1px solid var(--c64);border-radius:8px';
  const u = document.createElement('input');
  u.placeholder = 'رابط الجروب: facebook.com/groups/...';
  u.style.cssText = 'flex:1;min-width:240px';
  const n = document.createElement('input');
  n.placeholder = 'اسم الجروب (اختياري)';
  n.style.cssText = 'flex:1;min-width:160px';
  const ok = document.createElement('button');
  ok.className = 'btn pri'; ok.textContent = 'حفظ';
  const cancel = document.createElement('button');
  cancel.className = 'btn ghost'; cancel.textContent = 'إلغاء';
  const note = document.createElement('div');
  note.style.cssText = 'flex-basis:100%;font-size:12px;color:var(--ink3)';
  const close = () => { try { form.remove(); } catch (e) {} };
  cancel.onclick = close;
  ok.onclick = async () => {
    let url = String(u.value || '').trim();
    if (!url) { note.textContent = 'اكتب رابط الجروب الأول.'; return; }
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url.replace(/^\/+/, '');
    const m = url.match(/facebook\.com\/groups\/([^\/?#&]+)/i);
    if (!m) { note.textContent = 'الرابط مش رابط جروب فيسبوك.'; return; }
    const clean = 'https://www.facebook.com/groups/' + m[1];
    if (groupExists(clean, '')) { note.textContent = 'الجروب ده متضاف بالفعل.'; return; }
    const name = String(n.value || '').trim() || m[1];
    S.data.groups.push({ id: 'g' + Date.now().toString(36), name, url: clean, accountId: ($('#f-acc') || {}).value || '', open: null, added: Date.now() });
    await save(); renderGroups();
    note.textContent = 'اتضاف: ' + name;
    setTimeout(close, 900);
  };
  form.appendChild(u); form.appendChild(n); form.appendChild(ok); form.appendChild(cancel); form.appendChild(note);
  $('#g-add').insertAdjacentElement('afterend', form);
  try { u.focus(); } catch (e) {}
  u.addEventListener('keydown', e => { if (e.key === 'Enter') ok.click(); });
  n.addEventListener('keydown', e => { if (e.key === 'Enter') ok.click(); });
};
/* ---------- run ---------- */
function renderWave(items, cur) {
  const box = $('#wave'); if (!box) return;
  if (items) S.wave = items; else items = S.wave || [];
  box.innerHTML = '';
  const curId = cur ? cur.accountId + ':' + (cur.groupId || '') : '';
  if (!items || !items.length) { box.appendChild(el('div', 'd', 'مفيش دورة شغالة. اضغط تشغيل فوق.')); return; }
  items.forEach((it, k) => {
    const row = el('div', 'wrow' + (it.id === curId ? ' on' : ''));
    row.appendChild(el('span', 'wnum', String(k + 1)));
    row.appendChild(el('span', 'wname', it.groupName || it.groupId));
    const st = it.state === 'dry' ? 'تجريبي' : it.state === 'done' ? 'تم' : it.state === 'held' ? 'اتوقف' : it.state === 'failed' ? 'فشل' : it.state === 'skipped' ? 'اتخطى' : '';
    row.appendChild(el('span', 'wst ' + (it.state || ''), st));
    const why = it.err || it.why || ''; if (why) { row.title = why; const w = el('span', 'd', why); w.style.cssText = 'font-size:11px;margin-inline-start:8px;color:var(--ink3)'; row.appendChild(w); }
    box.appendChild(row);
  });
  const c = $('#wave-count'); if (c) c.textContent = items.length + ' جروب في الدورة';
}
const cid = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function contentsList() {
  const d = S.data;
  if (!Array.isArray(d.contents)) {
    const old = String((d.settings || {}).postText || '').trim();
    d.contents = [{ id: cid(), text: old, link: '', media: null }];
  }
  return d.contents;
}
function renderContents() {
  const host = $('#r-contents'); if (!host) return;
  if (host.contains(document.activeElement) && /^(TEXTAREA|INPUT)$/.test(document.activeElement.tagName)) return;   // do not wipe what is being typed
  host.innerHTML = '';
  const list = contentsList();
  host.appendChild(el('div', 'd', list.length > 1 ? 'البوستات بتتنشر بالترتيب واحد ورا التاني، ولما تخلص بيرجع للأول.' : 'اكتب نص البوست. تقدر تضيف لينك أو صورة أو فيديو أو ملف، وتضيف نصوص تانية تتبدل بالترتيب.'));
  list.forEach((c, i) => {
    const card = el('div', 'item'); card.style.cssText = 'display:block;margin:6px 0;padding:8px';
    const head = el('div', 'n'); head.appendChild(el('span', null, 'بوست ' + (i + 1) + (list.length > 1 ? ' من ' + list.length : '')));
    if (list.length > 1) { const del = el('button', 'btn', 'حذف'); del.style.marginInlineStart = 'auto'; del.onclick = async () => { list.splice(i, 1); await save(); renderContents(); window.api.run.plan().then(it => renderWave(it)); }; head.appendChild(del); }
    card.appendChild(head);
    const ta = el('textarea', 'body short'); ta.style.cssText = 'width:100%;min-height:56px;margin:6px 0'; ta.value = c.text || ''; ta.placeholder = 'نص البوست';
    ta.onchange = async () => { c.text = ta.value; if (i === 0) S.data.settings = Object.assign({}, settings(), { postText: ta.value }); await save(); };
    card.appendChild(ta);
    const link = el('input'); link.type = 'text'; link.dir = 'ltr'; link.style.cssText = 'width:100%;margin-bottom:6px'; link.value = c.link || ''; link.placeholder = 'لينك (اختياري). هيظهر معاه كارت المعاينة';
    link.onchange = async () => { c.link = link.value.trim(); await save(); };
    card.appendChild(link);
    const row = el('div', 'n');
    const info = el('span', 'd', c.media ? ((c.media.kind === 'video' ? 'فيديو: ' : c.media.kind === 'file' ? 'ملف: ' : 'صورة: ') + c.media.name) : 'من غير مرفق');
    const add = (label, kind) => { const b = el('button', 'btn', label); b.onclick = async () => { const m = await window.api.media.pick(kind); if (m) { c.media = m; await save(); renderContents(); } }; row.appendChild(b); };
    add('صورة / فيديو', 'media'); add('ملف', 'file');
    row.appendChild(info);
    if (c.media) { const rm = el('button', 'btn', 'شيل المرفق'); rm.onclick = async () => { c.media = null; await save(); renderContents(); }; row.appendChild(rm); }
    row.style.gap = '8px'; card.appendChild(row);
    host.appendChild(card);
  });
  const more = el('button', 'btn', '+ نص جديد'); more.onclick = async () => { list.push({ id: cid(), text: '', link: '', media: null }); await save(); renderContents(); };
  host.appendChild(more);
}
function renderRun() {
  const accs = $('#run-accs'); if (!accs) return; accs.innerHTML = '';
  if (!S.data.accounts.length) accs.appendChild(el('div', 'd', 'مفيش أكونتات.'));
  if (S.data.accounts.length) accs.appendChild(el('div', 'd', 'علّم على الأكونتات اللي هتنشر، واكتب كام بوست كل أكونت يعمله في دوره قبل ما ينتقل للي بعده. بعد الأخير بيرجع للأول.'));
  S.data.accounts.forEach(a => {
    const box = el('div', 'item');
    const n = el('div', 'n');
    const cb = el('input'); cb.type = 'checkbox'; cb.checked = a.join !== false; cb.title = 'يشارك في النشر';
    cb.style.marginInlineEnd = '8px';
    cb.onchange = async () => { a.join = cb.checked; await save(); renderRun(); };
    n.appendChild(cb); n.appendChild(el('span', null, a.label));
    n.appendChild(el('span', 'tag', a.active ? 'شغال' : 'متوقف'));
    const tl = el('label', 'dry', ' بوستات في الدور: '); tl.style.marginInlineStart = 'auto';
    const num = el('input'); num.type = 'number'; num.min = 1; num.max = 500; num.value = a.turn || 3; num.style.width = '56px'; num.disabled = a.join === false;
    num.onchange = async () => { a.turn = Math.max(1, Math.min(500, Math.floor(Number(num.value) || 3))); num.value = a.turn; await save(); window.api.run.plan().then(items => renderWave(items)); };
    tl.appendChild(num); n.appendChild(tl);
    box.appendChild(n);
    box.appendChild(el('div', 'd', pagesLine(a)));
    if (a.join === false) box.style.opacity = '.55';
    accs.appendChild(box);
  });
  $('#wave-count').textContent = S.data.groups.length + ' جروب محفوظ';
  renderContents();
  if (window.api.run) window.api.run.plan().then(items => window.api.run.status().then(st => renderWave(items, st && st.current)));
}
boot();

window.__sada = { S, renderAll, nav };

/* ---------- run controls ---------- */
const RUN_AR = { idle: 'متوقف', running: 'شغال', paused: 'موقوف مؤقتًا', stopped: 'واقف', done: 'خلص' };
function paintStatus(st) {
  if (!st) return;
  const running = st.state === 'running', paused = st.state === 'paused', live = running || paused;
  const chip = $('#state');
  if (chip) {
    const label = RUN_AR[st.state] || (st.state ? String(st.state) : RUN_AR.idle);
    chip.innerHTML = '<span class="pulse" style="background:' + (running ? 'var(--c75)' : paused ? 'var(--c10)' : 'var(--c9)') + ';box-shadow:none"></span>' + label;
    chip.style.color = running ? 'var(--c75)' : paused ? 'var(--c10)' : 'var(--c8)';
    chip.style.borderColor = running ? 'var(--c81)' : paused ? 'var(--c92)' : 'var(--c5)';
    chip.style.background = 'var(--c59)';
  }
  if ($('#b-start')) { $('#b-start').disabled = live; $('#b-start').textContent = paused ? 'كمّل النشر' : 'تشغيل النشر'; $('#b-start').title = 'بيشغّل النشر في الجروبات المعلّمة'; }
  if ($('#b-pause')) $('#b-pause').disabled = !running;
  if ($('#b-stop')) $('#b-stop').disabled = !live;
  if ($('#r-counts')) $('#r-counts').textContent = 'بعت ' + (st.counters ? st.counters.sent : 0) + ' · اتوقف ' + (st.counters ? st.counters.held : 0) + ' · فشل ' + (st.counters ? st.counters.failed : 0) + ' · من ' + st.total;
  if ($('#r-status')) {
    let t = '';
    const c = st.counters || {};
    if (running && st.current) t = 'الشغل على: ' + (st.current.groupName || '');
    else if (paused && st.pausedUntil) t = 'راحة لحد ' + new Date(st.pausedUntil).toLocaleTimeString('ar-EG');
    else if (st.state === 'idle' && st.total) t = 'الدورة خلصت: بعت ' + (c.sent || 0) + ' · اتوقف ' + (c.held || 0) + ' · فشل ' + (c.failed || 0) + ' · اتخطى ' + (c.skipped || 0) + ' من ' + st.total + (st.lastErr ? ' — آخر سبب: ' + st.lastErr : '');
    else if (st.state === 'stopped') t = 'وقفت الدورة بإيدك بعد ' + (c.sent || 0) + ' نشر';
    else if (st.lastErr) t = st.lastErr;
    $('#r-status').textContent = t;
  }
  if (window.api.run && (st.state === 'running' || st.state === 'paused' || st.total)) window.api.run.plan().then(items => renderWave(items, st.current));
}
if (window.api.run) {
  const settings = () => (S.data && S.data.settings) || {};
  const toggle = async () => {
    const cur = await window.api.run.status();
    if (cur.state === 'paused') return paintStatus(await window.api.run.resume());
    // Nothing runs when there is no page picked and no groups marked: say why instead of
    // starting a dry cycle that looks like it is working.
    let plan = [];
    try { plan = await window.api.run.plan(); } catch (e) { plan = []; }
    if (!plan || !plan.length) {
      const accs = S.data.accounts || [];
      const hasPage = accs.some(a => a.join !== false && (a.pages || []).some(p => p.selected));
      const why = !accs.length ? 'ضيف أكونت الأول من تبويب الأكونتات.'
        : !hasPage ? 'مفيش صفحة معلّمة على أي أكونت. علّم الصفحة اللي هينشر عليها من تبويب الأكونتات، وبعدها اجلب جروباتها.'
        : 'مفيش جروبات في الدورة. علّم الجروبات اللي هينشر عليها من تبويب الجروبات.';
      if ($('#r-status')) $('#r-status').textContent = why;
      if (typeof toast === 'function') { try { toast(why); } catch (e) {} }
      else if (typeof msg === 'function') { try { msg('#r-status', why, 'err'); } catch (e) {} }
      return;
    }
    paintStatus(await window.api.run.start());
  };
  if ($('#b-start')) $('#b-start').onclick = toggle;
  if ($('#b-pause')) $('#b-pause').onclick = async () => paintStatus(await window.api.run.pause());
  if ($('#b-stop')) $('#b-stop').onclick = async () => paintStatus(await window.api.run.stop());
  window.api.run.onStatus(paintStatus);
  if ($('#r-dry')) {
    $('#r-dry').checked = !!settings().dryRun;
    $('#r-dry').onchange = async () => {
      S.data.settings = Object.assign({}, settings(), { dryRun: $('#r-dry').checked });
      await save(); renderRun(); renderAccounts(); paintStatus(await window.api.run.status());
    };
  }
  // posting window and the daily cap per account
  const win = () => Object.assign({ on: false, days: [0, 1, 2, 3, 4], from: '09:00', to: '23:00' }, settings().window || {});
  function paintWindow() {
    const w = win();
    if (!$('#w-on')) return;
    $('#w-on').checked = !!w.on;
    Array.from(document.querySelectorAll('#w-days input')).forEach(c => { c.checked = (w.days || []).indexOf(Number(c.dataset.d)) >= 0; });
    $('#w-from').value = w.from || '09:00';
    $('#w-to').value = w.to || '23:00';
    { const cs = settings().dailyCapPerAccount; $('#r-cap').value = (cs == null || cs === '') ? 100 : (Number(cs) || 0); }
    const now = Date.now(), day = new Date(now).getDay();
    const open = !w.on || ((w.days || []).indexOf(day) >= 0);
    $('#w-note').textContent = !w.on ? 'من غير حد، النشر في أي وقت' : (open ? 'النشر مسموح النهاردة' : 'النهاردة مش من أيام النشر');
  }
  async function saveWindow() {
    const days = Array.from(document.querySelectorAll('#w-days input')).filter(c => c.checked).map(c => Number(c.dataset.d));
    const from = ($('#w-from').value || '09:00').trim(), to = ($('#w-to').value || '23:00').trim();
    if (!/^\d{1,2}:\d{2}$/.test(from) || !/^\d{1,2}:\d{2}$/.test(to)) { $('#w-note').textContent = 'اكتب الوقت بالشكل 09:00'; return; }
    if (!days.length) { $('#w-note').textContent = 'اختار يوم واحد على الأقل'; return; }
    S.data.settings = Object.assign({}, settings(), {
      window: { on: $('#w-on').checked, days, from, to },
      dailyCapPerAccount: Math.max(0, Math.min(200, Number($('#r-cap').value) || 0))
    });
    await save(); paintWindow();
  }
  ['#w-on', '#w-from', '#w-to', '#r-cap'].forEach(sel => { if ($(sel)) $(sel).onchange = saveWindow; });
  Array.from(document.querySelectorAll('#w-days input')).forEach(c => { c.onchange = saveWindow; });
  paintWindow();
  window.api.run.status().then(paintStatus);
}

/* ---------- report ---------- */
const RES_AR = { dry: 'تجريبي (مفيش نشر)', capped: 'وصل الحد', done: 'تم', held: 'اتعلّق', failed: 'فشل', skipped: 'اتخطى' };
function runLabel(r) {
  const d = new Date(r.startedAt);
  const st = r.state === 'done' ? 'خلصت' : r.state === 'stopped' ? 'اتوقفت' : 'شغالة';
  return d.toLocaleDateString('ar-EG') + ' · ' + d.toLocaleTimeString('ar-EG').replace(/[:.]/g, ':') + ' · ' + st;
}
async function renderGroupMemory() {
  if (!window.api.groups) return;
  const box = $('#rep-groups'); if (!box) return;
  const r = await window.api.groups.stats();
  box.innerHTML = '';
  if ($('#gm-count')) $('#gm-count').textContent = String((r.summary && r.summary.groups) || 0);
  if (!r.rows.length) { box.appendChild(el('div', 'd', 'لسه مفيش جروبات مسجّلة. أول دورة بتنشر بتبدأ الذاكرة.')); return; }
  r.rows.slice(0, 60).forEach(g => {
    const row = el('div', 'gm-row');
    const bits = [];
    if (g.posted) bits.push('نشر ' + g.posted);
    if (g.held) bits.push('اتعلّق ' + g.held);
    if (g.failed) bits.push('فشل ' + g.failed);
    row.appendChild(el('b', null, g.name));
    row.appendChild(el('span', null, bits.join(' · ') || '—'));
    if (g.skip) row.appendChild(el('span', 'gm-skip', 'مش بنحاول: ' + g.skip));
    box.appendChild(row);
  });
}

async function renderReport() {
  if (!window.api.report) return;
  renderGroupMemory();
  const runs = await window.api.report.runs();
  const sel = $('#rep-run'); if (!sel) return;
  const keep = sel.value;
  sel.innerHTML = '';
  if (!runs.length) {
    sel.classList.add('hide');
    $('#rep-stats').innerHTML = '';
    $('#rep-matrix').innerHTML = '<div class="d" style="padding:18px 6px">مفيش دورات لسه. شغّل دورة من تبويب النشر وبعدها التقرير هيتملى لوحده.</div>';
    $('#rep-accs').innerHTML = '';
    return;
  }
  sel.classList.remove('hide');
  runs.forEach((r, i) => { const o = el('option', null, runLabel(r)); o.value = String(i); sel.appendChild(o); });
  sel.value = keep && Number(keep) < runs.length ? keep : '0';
  const run = runs[Number(sel.value) || 0];
  const items = run.items || [];
  const c = items.reduce((a, it) => { a[it.result] = (a[it.result] || 0) + 1; return a; }, {});
  $('#rep-stats').innerHTML = '';
  [['جروبات اتنشر فيها', c.done || 0, 'g'], ['اتعلّق (مرة واحدة)', c.held || 0, 'o'], ['فشل', c.failed || 0, 'r'], ['إجمالي المختار', items.length, '']].forEach(([k, v, cls]) => {
    const box = el('div', 'repstat');
    box.appendChild(el('div', 'k', k));
    box.appendChild(el('div', 'v ' + cls, String(v)));
    $('#rep-stats').appendChild(box);
  });
  // matrix: rows groups, columns accounts
  const accs = []; const groups = [];
  items.forEach(it => {
    if (!accs.some(a => a.id === it.accountId)) accs.push({ id: it.accountId, label: it.accountLabel, page: it.page });
    if (!groups.some(g => g.id === it.groupId)) groups.push({ id: it.groupId, name: it.group });
  });
  const tbl = el('table', 'reptbl');
  const thead = el('thead'); const hr = el('tr');
  hr.appendChild(el('th', null, 'الجروب'));
  accs.forEach(a => hr.appendChild(el('th', null, a.label + (a.page ? ' — ' + a.page : ''))));
  thead.appendChild(hr); tbl.appendChild(thead);
  const tb = el('tbody');
  groups.forEach(g => {
    const tr = el('tr');
    tr.appendChild(el('td', 'gname', g.name));
    accs.forEach(a => {
      const it = items.find(x => x.groupId === g.id && x.accountId === a.id);
      const td = el('td');
      const st = it ? it.result : '';
      const pill = el('span', 'pill ' + (st || ''), st ? (RES_AR[st] || st) : '—');
      if (it && it.error) pill.title = it.error;
      td.appendChild(pill); tr.appendChild(td);
    });
    tb.appendChild(tr);
  });
  tbl.appendChild(tb);
  $('#rep-matrix').innerHTML = ''; $('#rep-matrix').appendChild(tbl);
  // per-account cards
  const box = $('#rep-accs'); box.innerHTML = '';
  accs.forEach(a => {
    const mine = items.filter(x => x.accountId === a.id);
    const cnt = mine.reduce((o, it) => { o[it.result] = (o[it.result] || 0) + 1; return o; }, {});
    const card = el('div', 'racc');
    card.appendChild(el('div', 'av', (a.label || '؟').slice(0, 1)));
    const nm = el('div', 'nm'); nm.appendChild(el('b', null, a.label || '')); nm.appendChild(el('small', null, a.page || 'من غير صفحة')); card.appendChild(nm);
    const nums = el('div', 'nums');
    [['تم', cnt.done || 0, 'g'], ['موافقة', cnt.held || 0, 'o'], ['فشل', cnt.failed || 0, 'r']].forEach(([k, v, cls]) => {
      const d = el('div', cls); d.appendChild(el('b', null, String(v))); d.appendChild(document.createTextNode(k)); nums.appendChild(d);
    });
    card.appendChild(nums); box.appendChild(card);
  });
  if (run.note) { const n = el('div', 'banner', run.note); box.appendChild(n); }
}
if (window.api.report) {
  const sel = $('#rep-run');
  if (sel) sel.onchange = () => renderReport();
  const bi = $('#rep-img');
  if (bi) bi.onclick = async () => { const r = await window.api.report.image(); if (r && r.ok) msg('#rep-msg', 'الصورة اتحفظت: ' + r.path, 'ok'); };
  const b = $('#rep-csv');
  if (b) b.onclick = async () => {
    const runs = await window.api.report.runs();
    if (!runs.length) return msg('#rep-msg', 'مفيش دورة تتصدّر.', 'err');
    const sel2 = $('#rep-run');
    const r = runs[Number(sel2.value) || 0];
    const res = await window.api.report.exportCsv(r.id);
    if (res && res.ok) msg('#rep-msg', 'اتصدّر: ' + res.path, 'ok');
    else if (res && res.canceled) msg('#rep-msg', '');
    else msg('#rep-msg', (res && res.error) || 'التصدير ماحصلش.', 'err');
  };
}

/* ---------- keyword group finder (فيسبوك) ---------- */
const OPEN_TXT = { open: 'النشر مفتوح', closed: 'محتاج موافقة / مقفول', unknown: 'مش واضح' };
function renderFinderAccs() {
  const sel = $('#f-acc'); if (!sel) return;
  const keep = sel.value;
  sel.innerHTML = '';
  const accs = S.data.accounts || [];
  if (!accs.length) { const o = document.createElement('option'); o.value = ''; o.textContent = 'مفيش أكونت'; sel.appendChild(o); return; }
  accs.forEach(a => { const o = document.createElement('option'); o.value = a.id; o.textContent = a.label || a.id; sel.appendChild(o); });
  if (keep && accs.some(a => a.id === keep)) sel.value = keep;
  if (typeof renderFinderPages === 'function') renderFinderPages();
}
// Which page the search runs as: the pages this account brought from Facebook.
function renderFinderPages() {
  const sel = $('#f-page'); if (!sel) return;
  const acc = (S.data.accounts || []).find(a => a.id === (($('#f-acc') || {}).value || ''));
  const keep = sel.value;
  sel.innerHTML = '';
  const none = document.createElement('option');
  none.value = ''; none.textContent = 'بحساب الأكونت نفسه';
  sel.appendChild(none);
  ((acc && acc.pages) || []).forEach(p => {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = (p.name || p.id) + (p.kind === 'profile' ? ' (بروفايل)' : '');
    sel.appendChild(o);
  });
  const sel0 = acc && (acc.pages || []).find(p => p.selected && p.kind !== 'profile');
  if (keep && Array.from(sel.options).some(o => o.value === keep)) sel.value = keep;
  else if (sel0) sel.value = sel0.id;
}
function finderPage() {
  const acc = (S.data.accounts || []).find(a => a.id === (($('#f-acc') || {}).value || ''));
  const id = ($('#f-page') || {}).value || '';
  const p = ((acc && acc.pages) || []).find(x => x.id === id);
  return p ? { id: p.id, name: p.name || '', url: p.url || '', numId: p.numId || '', kind: p.kind === 'profile' ? 'profile' : 'page' } : null;
}
function groupExists(url, name) {
  const clean = u => String(u || '').replace(/\?.*$/, '').replace(/\/$/, '');
  return (S.data.groups || []).some(g => clean(g.url) === clean(url) || (name && g.name === name));
}
function renderFinderRows(rows) {
  const box = $('#f-res'); if (!box) return;
  box.innerHTML = '';
  rows.forEach(r => {
    const row = el('div', 'frow');
    row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:7px 4px;border-bottom:1px solid var(--c64)';
    const nm = el('div', 'n', r.name); nm.style.cssText = 'flex:1;font-size:13px';
    const mem = el('span', 'chip', r.members ? r.members.toLocaleString('ar-EG') + ' عضو' : 'الأعضاء مش ظاهرين');
    const op = el('span', 'chip', OPEN_TXT[r.open] || OPEN_TXT.unknown);
    op.style.color = r.open === 'open' ? 'var(--c75)' : r.open === 'closed' ? 'var(--c76)' : 'var(--c8)';
    const add = el('button', 'btn pri', groupExists(r.url, r.name) ? 'موجود' : 'ضيف');
    add.style.padding = '4px 12px';
    if (groupExists(r.url, r.name)) add.disabled = true;
    add.onclick = async () => {
      if (groupExists(r.url, r.name)) return;
      S.data.groups.push({ id: 'g' + Date.now().toString(36) + Math.floor(Math.random() * 90), name: r.name, url: r.url, accountId: ($('#f-acc') || {}).value || '', found: Date.now() });
      await save(); renderGroups(); paintFinder(); msg('#f-msg', 'اتضاف: ' + r.name, 'ok');
    };
    row.appendChild(nm); row.appendChild(mem); row.appendChild(op); row.appendChild(add);
    box.appendChild(row);
  });
}
function finderFiltered() {
  const all = S.found || [];
  const minEl = $('#f-min'), openEl = $('#f-open'), sortEl = $('#f-sort');
  const min = Number((minEl && minEl.value) || 0) || 0;
  const onlyOpen = !!(openEl && openEl.checked);
  const sort = (sortEl && sortEl.value) || 'm-desc';
  const rows = all.filter(r => (!min || (Number(r.members) || 0) >= min) && (!onlyOpen || r.open === 'open'));
  const by = {
    'm-desc': (a, b) => (Number(b.members) || 0) - (Number(a.members) || 0),
    'm-asc': (a, b) => (Number(a.members) || 0) - (Number(b.members) || 0),
    'n-asc': (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar')
  }[sort];
  return by ? rows.slice().sort(by) : rows;
}
function paintFinder() {
  const rows = finderFiltered();
  renderFinderRows(rows);
  const n = $('#f-count');
  if (n) n.textContent = (S.found && S.found.length) ? (rows.length + ' من ' + S.found.length) : '٠';
  const b = $('#f-csv'); if (b) b.disabled = !rows.length;
}
if ($('#f-acc')) $('#f-acc').onchange = renderFinderPages;
['#f-min', '#f-sort'].forEach(sel => { const e = $(sel); if (e) { e.oninput = paintFinder; e.onchange = paintFinder; } });
if ($('#f-open')) $('#f-open').onchange = paintFinder;
if ($('#f-csv')) $('#f-csv').onclick = async () => {
  const rows = finderFiltered();
  if (!rows.length) return msg('#f-msg', 'مفيش نتايج تتصدّر.', 'err');
  msg('#f-msg', 'بيصدّر…');
  const r = await window.api.finder.export({ keyword: ($('#g-find').value || '').trim(), rows });
  if (r && r.ok) msg('#f-msg', 'اتصدّر ' + (r.count || rows.length) + ' جروب: ' + r.path, 'ok');
  else if (r && r.canceled) msg('#f-msg', '');
  else msg('#f-msg', (r && r.error) || 'التصدير ماحصلش.', 'err');
};
if ($('#f-go')) {
  $('#f-go').onclick = async () => {
    const kw = ($('#g-find').value || '').trim();
    if (kw.length < 2) return msg('#f-msg', 'اكتب كلمة أكتر من حرفين في الخانة.', 'err');
    const accId = ($('#f-acc') || {}).value || '';
    if (!accId) return msg('#f-msg', 'ضيف أكونت الأول.', 'err');
    const box = $('#f-box'); if (box) box.style.display = 'block';
    const pg = finderPage();
    msg('#f-msg', pg ? ('بيدوّر في فيسبوك بهوية «' + pg.name + '»…') : 'بيدوّر في فيسبوك بحساب الأكونت…', '');
    const r = await window.api.finder.search(accId, kw, pg);
    if (!r || !r.ok) { S.found = []; paintFinder(); return msg('#f-msg', (r && r.error) || 'البحث ماحصلش.', 'err'); }
    S.found = r.rows || [];
    paintFinder();
    msg('#f-msg', r.error || '', r.error ? 'err' : 'ok');
  };
  $('#f-close').onclick = () => { const b = $('#f-box'); if (b) b.style.display = 'none'; };
}
const _renderGroups = renderGroups;
renderGroups = function () { _renderGroups(); renderFinderAccs(); };
const _renderAll = renderAll;
renderAll = function () { _renderAll(); renderFinderAccs(); };

/* ---------- الوضع الليلي / النهاري ---------- */
const THEME_KEY = 'sada.theme';
const THEME_ICON = {
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 14.6A8.6 8.6 0 0 1 9.4 3.5 8.6 8.6 0 1 0 20.5 14.6z"/></svg>',
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4.1"/><path d="M12 2.7v2.2M12 19.1v2.2M2.7 12h2.2M19.1 12h2.2M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"/></svg>'
};
function currentTheme() { return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'; }
function paintTheme() {
  const b = document.getElementById('theme');
  if (!b) return;
  const t = currentTheme();
  b.innerHTML = (t === 'light' ? THEME_ICON.moon : THEME_ICON.sun) + '<span>' + (t === 'light' ? 'ليلي' : 'نهاري') + '</span>';
  const tip = t === 'light' ? 'تحويل للوضع الليلي' : 'تحويل للوضع النهاري';
  b.title = tip; b.setAttribute('aria-label', tip);
}
function setTheme(t) {
  document.documentElement.setAttribute('data-theme', t === 'dark' ? 'dark' : 'light');
  try { localStorage.setItem(THEME_KEY, t); } catch (e) {}
  paintTheme();
}
(function initTheme() {
  let t = 'light';
  try { t = localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light'; } catch (e) {}
  document.documentElement.setAttribute('data-theme', t);
  const b = document.getElementById('theme');
  if (b) b.addEventListener('click', function () { setTheme(currentTheme() === 'light' ? 'dark' : 'light'); });
  paintTheme();
})();

// ===== التحديثات =====
const U = { info: null };
function uMsg(t, k) { msg('#u-msg', t, k); }
function setDl(on, label) { const b = $('#u-dl'); if (!b) return; b.disabled = !on; if (label) b.textContent = label; }
async function updCheck(manual) {
  const b = $('#u-check'); if (b) b.disabled = true;
  if (manual) uMsg('بيدور على تحديث...', '');
  let r = null;
  try { r = await window.api.upd.check(); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
  if (b) b.disabled = false;
  U.info = r;
  if (!r || !r.ok) {
    $('#u-latest').textContent = '—';
    setDl(false);
    const badge = $('#u-badge'); if (badge) badge.classList.add('hide');
    uMsg((r && r.error) || 'مش قادر أوصل لسيرفر التحديثات. اتأكد من النت وجرب تاني.', 'err');
    return;
  }
  $('#u-latest').textContent = r.latest;
  if ($('#u-notes')) $('#u-notes').textContent = r.notes || '';
  const badge = $('#u-badge'); if (badge) badge.classList.toggle('hide', !r.available);
  if (r.available) {
    setDl(true, 'نزّل ملف التثبيت ' + r.latest);
    uMsg('فيه نسخة جديدة (' + r.latest + '). دوس «نزّل ملف التثبيت»، وبعد ما ينزل دوس «افتح فولدر البرنامج» وفك الملف هناك.', 'ok');
  } else {
    setDl(false);
    uMsg('إنت على آخر إصدار (' + r.current + ').', 'ok');
  }
}
if ($('#u-check')) {
  $('#u-check').addEventListener('click', () => updCheck(true));
  if ($('#u-dl')) $('#u-dl').addEventListener('click', async () => {
    if (!U.info || !U.info.ok || !U.info.available) { await updCheck(true); return; }
    const url = U.info.setup || '';
    if (!url) { uMsg('مفيش لينك تحميل في المانيفست. جرّب «تحقق من التحديثات» تاني بعد شوية.', 'err'); return; }
    const r = await window.api.upd.openDownload(url);
    if (!r || !r.ok) uMsg((r && r.error) || 'مش قادر أفتح المتصفح.', 'err');
    else uMsg('فتحت صفحة التحميل في المتصفح. بعد ما ينزل الملف، دوس «افتح فولدر البرنامج» وفك الملف جواه.', 'ok');
  });
  if ($('#u-logbtn')) $('#u-logbtn').addEventListener('click', async () => {
    const t = await window.api.upd.log();
    const el = $('#u-msg');
    el.className = 'msg';
    el.textContent = '';
    if (!t) { uMsg('السجل فاضي — مفيش حاجة اتسجلت.', 'err'); return; }
    const pre = document.createElement('pre');
    pre.className = 'uplog';
    pre.textContent = t;
    el.appendChild(pre);
  });
  if ($('#u-folder')) $('#u-folder').addEventListener('click', async () => {
    const r = await window.api.upd.openFolder();
    if (!r || !r.ok) uMsg((r && r.error) || 'مش قادر أفتح فولدر البرنامج.', 'err');
  });
  window.api.app.version().then(v => { const e = $('#s-ver'); if (e) e.textContent = v; });
  setTimeout(() => { updCheck(false); }, 5000);
}
