// Reads, from the account's own signed-in browser profile, the pages the account
// administers and the groups it has joined. Read only: it never joins, follows,
// posts or clicks anything. One page load per call, with a few slow scrolls.

const sleep = ms => new Promise(r => setTimeout(r, ms));
const PAGES_URL = 'https://www.facebook.com/pages/?category=your_pages';
const GROUPS_URL = 'https://www.facebook.com/groups/joins/';

const RESERVED = /^(pages|groups|watch|marketplace|gaming|events|friends|bookmarks|settings|help|policies|privacy|login|reel|reels|stories|photo|photos|video|videos|hashtag|search|notifications|messages|ads|business|profile\.php|people|public|about|create|latest|saved|memories|fundraisers|offers|jobs|feeds|login\.php|recover|ig|l\.php|story\.php|permalink\.php|share|sharer)$/i;

const EXTRACT_PAGES = `(() => {
  const out = [], seen = {};
  const res = ${RESERVED.toString()};
  for (const a of Array.from(document.querySelectorAll('a[href]'))) {
    let u; try { u = new URL(a.href, location.href); } catch (e) { continue; }
    if (!/(^|\\.)facebook\\.com$/.test(u.hostname)) continue;
    let id = '';
    if (u.pathname === '/profile.php') id = u.searchParams.get('id') || '';
    else { const seg = u.pathname.split('/').filter(Boolean); if (seg.length === 1 && !res.test(seg[0])) id = seg[0]; }
    if (!id || seen[id]) continue;
    let name = ((a.innerText || '').split('\\n').map(x => x.trim()).filter(Boolean)[0] || '');
    if (!name) name = (a.getAttribute('aria-label') || '').replace(/^\\s*صورة ملف\\s*/, '').replace(/\\s*الشخصي\\s*$/, '').replace(/^Profile picture of\\s*/i, '').replace(/\\s+/g, ' ').trim();
    if (!name || name.length < 2 || name.length > 90) continue;
    if (!a.closest('[role="main"]')) continue;
    seen[id] = 1;
    const img = a.querySelector('img');
    const aria = a.getAttribute('aria-label') || '';
    const profile = /^\\s*(صورة ملف|Profile picture)/i.test(aria) || /الشخصي\\s*$/.test(name);
    name = name.replace(/^\\s*صورة ملف\\s*/, '').replace(/\\s*الشخصي\\s*$/, '').replace(/^Profile picture of\\s*/i, '').replace(/\\s+/g, ' ').trim() || name;
    out.push({ id, name, profile, url: 'https://www.facebook.com/' + (u.pathname === '/profile.php' ? 'profile.php?id=' + id : id), img: img ? img.src : '' });
  }
  return out;
})()`;

const EXTRACT_GROUPS = `(() => {
  const out = [], seen = {};
  for (const a of Array.from(document.querySelectorAll('a[href*="/groups/"]'))) {
    const m = (a.href || '').match(/\\/groups\\/([^\\/?#&]+)/);
    if (!m || seen[m[1]] || /^(joins|feed|discover|create|category|search)$/i.test(m[1])) continue;
    const name = ((a.innerText || '').split('\\n').map(x => x.trim()).filter(Boolean)[0] || '').replace(/\\s*آخر نشاط.*$/, '');
    if (!name || name.length < 2) continue;
    let text = name, box = a;
    for (let i = 0; i < 4 && box.parentElement; i++) {
      box = box.parentElement;
      const t = (box.innerText || '').replace(/\\s+/g, ' ').trim();
      if (t && t.length > 400) break;
      if (t && t.length <= 220) text = t;
    }
    seen[m[1]] = 1;
    out.push({ id: m[1], name: name.slice(0, 120), text: text.slice(0, 300) });
  }
  return out;
})()`;

// One scroll step. Facebook keeps its list in an inner scrolling box and loads more when the
// LAST item comes into view, so: bring the last item into view, scroll every scrollable
// ancestor of it to the bottom, then the page itself. Returns a fingerprint of the list so the
// caller can tell whether anything new loaded.
const SCROLL = `(() => {
  const links = Array.from(document.querySelectorAll('a[href*="/groups/"], [role="main"] a[href]'));
  const last = links[links.length - 1];
  if (last) { try { last.scrollIntoView({ block: 'end' }); } catch (e) {} }
  let n = last ? last.parentElement : null;
  while (n && n !== document.body) { if (n.scrollHeight > n.clientHeight + 40) n.scrollTop = n.scrollHeight; n = n.parentElement; }
  Array.from(document.querySelectorAll('div')).forEach(d => { if (d.scrollHeight > d.clientHeight + 200 && /(auto|scroll)/.test(getComputedStyle(d).overflowY)) d.scrollTop = d.scrollHeight; });
  window.scrollTo(0, document.documentElement.scrollHeight);
  return links.length + ':' + document.documentElement.scrollHeight;
})()`;
const FINGER = `(() => document.querySelectorAll('a[href]').length + ':' + document.documentElement.scrollHeight)()`;

const IDLE_ROUNDS = 5;      // the only normal stop: this many rounds in a row with nothing new
const SAFETY_ROUNDS = 200;  // protection only

// Reads the list by scrolling, ACCUMULATING every id ever seen (Facebook removes off-screen items from the page,
// so the page at any moment is not the whole list). Stops only after IDLE_ROUNDS consecutive rounds with no new id.
async function readAll(win, script, { known = {}, onProgress = () => {}, wallMs = 20 * 60 * 1000 } = {}) {
  const wc = win.webContents;
  const acc = new Map();
  const t0 = Date.now();
  while (Date.now() - t0 < 20000) {           // first paint
    const r = (await wc.executeJavaScript(script)) || [];
    if (r.length) { r.forEach(x => x.id && !acc.has(x.id) && acc.set(x.id, x)); break; }
    await sleep(900);
  }
  if (!acc.size) return { rows: [], rounds: 0, stoppedBecause: 'nothing-on-first-paint' };
  let idle = 0, rounds = 0, why = '';
  onProgress({ found: acc.size, rounds });
  while (true) {
    if (rounds >= SAFETY_ROUNDS) { why = 'safety-limit-' + SAFETY_ROUNDS; break; }
    if (Date.now() - t0 > wallMs) { why = 'time-limit'; break; }
    rounds++;
    const before = acc.size;
    const f0 = await wc.executeJavaScript(FINGER);
    await wc.executeJavaScript(SCROLL);
    try { wc.sendInputEvent({ type: 'mouseWheel', x: 500, y: 450, deltaX: 0, deltaY: -1500, canScroll: true }); } catch (e) {}
    // wait for the list to actually change (up to ~7 s), then a short settle
    let waited = 0, changed = false;
    while (waited < 7000) {
      await sleep(500); waited += 500;
      const f1 = await wc.executeJavaScript(FINGER);
      if (f1 !== f0) { changed = true; break; }
    }
    await sleep(600 + Math.floor(Math.random() * 600));
    const r = (await wc.executeJavaScript(script)) || [];
    r.forEach(x => x.id && !acc.has(x.id) && acc.set(x.id, x));
    const fresh = acc.size - before;
    if (fresh > 0) idle = 0; else idle++;
    onProgress({ found: acc.size, rounds });
    if (idle >= IDLE_ROUNDS) { why = 'list-ended: ' + IDLE_ROUNDS + ' rounds with nothing new'; break; }
  }
  return { rows: Array.from(acc.values()), rounds, stoppedBecause: why };
}

function dedupe(rows) { const s = {}; return rows.filter(r => r.id && !s[r.id] && (s[r.id] = 1)); }

async function fetchPages(win, opts = {}) {
  try { await win.loadURL(PAGES_URL); }
  catch (e) { return { ok: false, rows: [], error: 'الصفحة مفتحتش: ' + String((e && e.message) || e) }; }
  const r = await readAll(win, EXTRACT_PAGES, opts);
  let me = '';
  try { const cs = await win.webContents.session.cookies.get({ url: 'https://www.facebook.com', name: 'c_user' }); me = (cs[0] && cs[0].value) || ''; } catch (e) {}
  const rows = dedupe(r.rows).map(x => Object.assign({}, x, { kind: (x.profile || (me && x.id === me)) ? 'profile' : 'page' }));
  if (!rows.length) return { ok: true, rows: [], error: 'مالقيتش صفحات ظاهرة للأكونت ده. تأكد إنه أدمن على صفحة، وجرّب تاني.' };
  return { ok: true, rows, rounds: { rounds: r.rounds, stoppedBecause: r.stoppedBecause } };
}

function parseOpen(text) {
  const t = String(text || '');
  if (/مغلق|مقفول|خاص|Closed|Private/i.test(t)) return 'closed';
  if (/عام|عامة|Public/i.test(t)) return 'open';
  return 'unknown';
}

// ---- the page's own groups -------------------------------------------------------------
// /groups/joins/ lists the groups of whoever is ACTING. In the account's session that is the personal
// profile, which is why the page picker showed the account's groups. To list a page's groups the
// session has to act as the page: Facebook marks that with the i_user cookie (= the page's numeric id).
// We set it only for this read, check that Facebook really switched, and ALWAYS remove it afterwards.
// If the switch cannot be proven, we return an error. We never fall back to the account's groups.
function parseNumericId(html) {
  const h = String(html || '');
  const pats = [/"delegate_page_id":"(\d{5,})"/, /"pageID":"(\d{5,})"/, /"page_id":"(\d{5,})"/, /"entity_id":"(\d{5,})"/, /fb:\/\/page\/\?id=(\d{5,})/, /"profile_id":"(\d{5,})"/];
  for (const re of pats) { const m = h.match(re); if (m) return m[1]; }
  return '';
}
function parseActingId(html) {
  const h = String(html || '');
  let m = h.match(/"ACCOUNT_ID":"(\d+)"/); if (m) return m[1];
  m = h.match(/"actorID":"(\d+)"/); if (m) return m[1];
  return '';
}
async function resolvePageId(win, page) {
  if (page && page.numId && /^\d+$/.test(String(page.numId))) return String(page.numId);
  if (page && /^\d{5,}$/.test(String(page.id || ''))) return String(page.id);
  if (!page || !page.url) return '';
  try { await win.loadURL(page.url); } catch (e) { return ''; }
  await sleep(2500);
  const html = await win.webContents.executeJavaScript('document.documentElement.innerHTML');
  return parseNumericId(html);
}
async function clearActing(win) { try { await win.webContents.session.cookies.remove('https://www.facebook.com', 'i_user'); } catch (e) {} }

async function fetchGroups(win, opts = {}) {
  const prog = opts.onProgress || (() => {});
  const isProfile = !!(opts.page && opts.page.kind === 'profile');
  const page = isProfile ? null : (opts.page || null);   // a personal profile is read as the account itself
  let pageId = '';
  prog({ phase: isProfile ? 'بيقرا جروبات البروفايل الشخصي (بحساب الأكونت)…' : 'بيجهّز هوية الصفحة…' });
  if (page) {
    pageId = await resolvePageId(win, page);
    if (!pageId) return { ok: false, rows: [], error: 'مقدرتش أعرف رقم الصفحة «' + (page.name || '') + '» من فيسبوك. افتح الصفحة مرة وجرّب تاني.' };
    try {
      await win.webContents.session.cookies.set({ url: 'https://www.facebook.com', name: 'i_user', value: pageId, domain: '.facebook.com', path: '/', secure: true, httpOnly: false });
    } catch (e) { return { ok: false, rows: [], error: 'مقدرتش أبدّل لهوية الصفحة: ' + String((e && e.message) || e) }; }
  } else { await clearActing(win); }
  try {
    try { await win.loadURL(GROUPS_URL); }
    catch (e) { return { ok: false, rows: [], error: 'الصفحة مفتحتش: ' + String((e && e.message) || e) }; }
    await sleep(2500);
    prog({ phase: 'فتحت قائمة الجروبات، بيبدأ القراءة…' });
    if (page) {
      const acting = parseActingId(await win.webContents.executeJavaScript('document.documentElement.innerHTML'));
      if (acting !== pageId) {
        return { ok: false, rows: [], notSwitched: true, error: 'فيسبوك ما بدّلش لهوية الصفحة «' + (page.name || '') + '» (الهوية الحالية: ' + (acting || 'مش معروفة') + '). مش هعرض جروبات الأكونت بدالها. جرّب تاني أو ابعتلنا الرسالة دي.' };
      }
    }
    const r = await readAll(win, EXTRACT_GROUPS, opts);
    const rows = dedupe(r.rows).map(x => ({ id: x.id, name: x.name, url: 'https://www.facebook.com/groups/' + x.id, open: parseOpen(x.text) }));
    const info = { rounds: r.rounds, stoppedBecause: r.stoppedBecause };
    if (!rows.length) return { ok: true, rows: [], empty: true, pageId, rounds: info, error: page ? 'الصفحة «' + (page.name || '') + '» مش عضو في أي جروب. اتأكد إنها انضمت لجروبات بهويتها، مش بهوية الأكونت.' : 'مالقيتش جروبات ظاهرة.' };
    return { ok: true, rows, pageId, profile: isProfile, rounds: info };
  } finally { if (page) await clearActing(win); }
}

module.exports = { EXTRACT_PAGES, EXTRACT_GROUPS, SCROLL, FINGER, readAll, fetchPages, fetchGroups, parseOpen, parseNumericId, parseActingId, clearActing, PAGES_URL, GROUPS_URL };
