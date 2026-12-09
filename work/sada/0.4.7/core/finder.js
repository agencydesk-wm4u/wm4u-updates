// Finds Facebook groups by keyword inside the account's own browser profile.
// It only reads the search page and lists what it shows: it never joins a group,
// never sends a request and never posts. Adding a group is a click the user makes.

const sleep = ms => new Promise(r => setTimeout(r, ms));

function searchUrl(keyword) {
  return 'https://www.facebook.com/search/groups/?q=' + encodeURIComponent(String(keyword || '').trim());
}

// Read every group link the search page is showing, with the text around it.
const EXTRACT = `(() => {
  const out = [], seen = {};
  const memRe = /([0-9\u0660-\u0669][0-9\u0660-\u0669.,]*)\\s*(ألف|الف|k|K)?\\s*(عضو|أعضاء|اعضاء|member|members)/i;
  const anchors = Array.from(document.querySelectorAll('a[href*="/groups/"]'));
  for (const a of anchors) {
    const href = a.href || '';
    const m = href.match(/\\/groups\\/([^\\/?#&]+)/);
    if (!m || seen[m[1]]) continue;
    const name = (a.innerText || a.textContent || '').replace(/\\s+/g, ' ').trim();
    if (!name || name.length < 2) continue;
    let text = name, box = a;
    for (let i = 0; i < 4 && box.parentElement; i++) {
      box = box.parentElement;
      const t = (box.innerText || '').replace(/\\s+/g, ' ').trim();
      if (t && t.length > 400) break;
      if (t && t.length <= 200) { text = t; if (memRe.test(t)) break; }
    }
    seen[m[1]] = 1;
    out.push({ id: m[1], name: name.slice(0, 120), text: text.slice(0, 300) });
  }
  return out;
})()`;

const AR_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };
function toAsciiDigits(s) { return String(s || '').replace(/[٠-٩]/g, d => AR_DIGITS[d] || d); }

// "12.5 ألف عضو" -> 12500, "3,400 members" -> 3400, "1.2K members" -> 1200
function parseMembers(text) {
  const t = toAsciiDigits(text);
  const re = /([0-9][0-9.,]*)\s*(ألف|الف|k|K)?\s*(عضو|أعضاء|اعضاء|member|members)/i;
  const m = t.match(re);
  if (!m) return null;
  let n = Number(String(m[1]).replace(/,/g, ''));
  if (!isFinite(n) || n <= 0) return null;
  if (m[2]) n = Math.round(n * 1000);
  return n;
}

// Is the group open for anyone to post in, or does it need approval / is it closed?
function parseOpen(text) {
  const t = String(text || '');
  if (/مغلق|مقفول|خاص|Closed|Private/i.test(t)) return 'closed';
  if (/عام|عامة|Public/i.test(t)) return 'open';
  return 'unknown';
}

function toRow(raw) {
  const members = parseMembers(raw.text) || parseMembers(raw.name);
  const open = parseOpen(raw.text);
  return { id: raw.id, name: raw.name, url: 'https://www.facebook.com/groups/' + raw.id, members, open };
}

// Facebook fills the results list lazily: it only adds the next rows when the list is
// scrolled to its end. Without this the page shows one screenful (about 7 groups) and stops.
const SCROLL = `(() => {
  const links = Array.from(document.querySelectorAll('a[href*="/groups/"]'));
  const last = links[links.length - 1];
  if (last) { try { last.scrollIntoView({ block: 'end' }); } catch (e) {} }
  let n = last ? last.parentElement : null;
  while (n && n !== document.body) { if (n.scrollHeight > n.clientHeight + 40) n.scrollTop = n.scrollHeight; n = n.parentElement; }
  Array.from(document.querySelectorAll('div')).forEach(d => { if (d.scrollHeight > d.clientHeight + 200 && /(auto|scroll)/.test(getComputedStyle(d).overflowY)) d.scrollTop = d.scrollHeight; });
  window.scrollTo(0, document.documentElement.scrollHeight);
  return document.querySelectorAll('a[href*="/groups/"]').length + ':' + document.documentElement.scrollHeight;
})()`;

async function extractPage(win, timeoutMs = 25000) {
  const t0 = Date.now();
  let rows = [];
  while (Date.now() - t0 < timeoutMs) {
    rows = await win.webContents.executeJavaScript(EXTRACT);
    if (rows && rows.length) break;
    await sleep(700);
  }
  return rows || [];
}

// Returns { ok, rows, error }
async function searchGroups({ win, keyword, timeoutMs = 30000 }) {
  const kw = String(keyword || '').trim();
  if (kw.length < 2) return { ok: false, rows: [], error: 'اكتب كلمة أكتر من حرفين.' };
  try {
    await win.loadURL(searchUrl(kw));
  } catch (e) {
    return { ok: false, rows: [], error: 'الصفحة مفتحتش: ' + String(e && e.message || e) };
  }
  const seen = {}, rows = [];
  const merge = raw => {
    (raw || []).forEach(r => {
      const row = toRow(r);
      if (!row.id || seen[row.id]) return;
      seen[row.id] = 1;
      rows.push(row);
    });
  };
  merge(await extractPage(win, timeoutMs));
  // keep scrolling until the list stops growing, so one press returns the whole page of results
  const idleLimit = 4;
  const maxRounds = 40;
  let idle = 0, last = rows.length;
  for (let i = 0; i < maxRounds && idle < idleLimit; i++) {
    try { await win.webContents.executeJavaScript(SCROLL); } catch (e) { break; }
    await sleep(1100);
    merge(await win.webContents.executeJavaScript(EXTRACT));
    if (rows.length > last) { idle = 0; last = rows.length; } else { idle++; }
  }
  if (!rows.length) return { ok: true, rows: [], error: 'مفيش جروبات ظاهرة بكلمة «' + kw + '». جرّب كلمة تانية.' };
  return { ok: true, rows };
}

module.exports = { searchUrl, extractPage, searchGroups, toRow, parseMembers, parseOpen };
