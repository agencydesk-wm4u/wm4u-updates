// Sada run engine: builds the posting cycle and paces it.
// Posting itself is injected as `post` so the whole thing can be tested without Facebook.
// Rules from his spec: one account at a time, its groups in a ring, N groups per cycle,
// a pause every so many minutes, a held post is tried exactly once and never again.

const sched = require('./sched');
const groups = require('./groups');

const IDLE = 'idle', RUNNING = 'running', PAUSED = 'paused', STOPPED = 'stopped';

function hash(s) { let h = 2166136261; for (let i = 0; i < String(s).length; i++) { h ^= String(s).charCodeAt(i); h = Math.imul(h, 16777619); } return Math.abs(h); }

// Build the work list. Each active account that takes part has its own list (its ticked pages and groups,
// or the old group ring). The queue is built in TURNS: account 1 posts its `turn` posts, then account 2 its own
// `turn`, and so on, then back to account 1, until every list is used. The user picks who takes part and how many.
function accountItems(data, a, perCycleDefault) {
  const items = [];
  if (Array.isArray(a.pages) && a.pages.length) {
    // pages the user ticked, each with its ticked groups and a post count per group.
    // Posts go round-robin so the same group is never hit twice in a row.
    a.pages.filter(p => p.selected).forEach(p => {
      const gs = (p.groups || []).filter(g => g.selected && g.url).map(g => ({ g, n: Math.max(1, Math.min(20, Number(g.posts) || 1)) }));
      const most = gs.reduce((m, x) => Math.max(m, x.n), 0);
      for (let k = 0; k < most; k++) gs.forEach(x => {
        if (k < x.n) items.push({ id: a.id + ':' + p.id + ':' + x.g.id + ':' + k, accountId: a.id, pageId: p.id, pageName: p.name || '', groupId: x.g.id, groupName: x.g.name || '', groupUrl: x.g.url, state: 'pending', tries: 0 });
      });
    });
    return items;
  }
  const groups = (data.groups || []).filter(g => !g.accountId || g.accountId === a.id);
  const n = Math.max(1, Math.min(Number(a.rate) || perCycleDefault || 3, groups.length || 1));
  const start = (Number(a.cursor) || 0) % Math.max(groups.length, 1);
  const ring = groups.length ? groups.slice(start).concat(groups.slice(0, start)) : [];
  ring.slice(0, n).forEach(g => items.push({ id: a.id + ':' + g.id, accountId: a.id, groupId: g.id, groupName: g.name || '', state: 'pending', tries: 0 }));
  return items;
}
function turnSize(a) { return Math.max(1, Math.min(500, Math.floor(Number(a.turn) || 3))); }
function plan(data, opts = {}) {
  const perCycleDefault = Number(opts.perCycle) || 0;
  const accs = (data.accounts || []).filter(a => a.active !== 0 && a.active !== false && a.join !== false);
  const lists = accs.map(a => ({ a, q: accountItems(data, a, perCycleDefault), turn: turnSize(a) }));
  const items = [];
  while (lists.some(x => x.q.length)) {
    lists.forEach(x => { for (let k = 0; k < x.turn && x.q.length; k++) { const it = x.q.shift(); it.turnNo = items.length; items.push(it); } });
  }
  return items;
}

function createEngine({ getData, saveData, post, log = () => {}, clock = () => Date.now(), dailyUsed: opts_daily = null, bumpDaily: opts_bump = null, skipReason: opts_skip = null, recordGroup: opts_record = null }) {
  let st = IDLE, queue = [], i = 0, nextAt = 0, pausedUntil = 0, lastErr = '', lastRestSent = -1, blockedAccount = '', wait = '', counters = { sent: 0, held: 0, failed: 0, skipped: 0, capped: 0, dry: 0 };
  const dailyUsed = typeof opts_daily === 'function' ? opts_daily : null;
  const settings = () => (getData().settings || {});
  const gapMs = (item) => {
    const s = settings();
    const base = (Number(s.gapSec) || 240) * 1000;
    const j = 0.7 + (hash(item.id) % 61) / 100;      // 0.70x .. 1.30x, stable per item
    return Math.round(base * j);
  };
  function status() {
    return { state: st, total: queue.length, done: i, counters, nextAt, pausedUntil, lastErr, blockedAccount, wait,
      current: queue[i] ? { accountId: queue[i].accountId, groupId: queue[i].groupId, groupName: queue[i].groupName } : null };
  }
  function start() {
    if (st === RUNNING) return status();
    const data = getData();
    if (!(data.accounts || []).some(a => a.active !== 0 && a.active !== false && a.join !== false)) { lastErr = 'مفيش أكونت مختار يشارك. علّم على أكونت واحد على الأقل.'; return status(); }
    queue = plan(data); i = 0; counters = { sent: 0, held: 0, failed: 0, skipped: 0, capped: 0, dry: 0 }; lastRestSent = -1; lastErr = ''; wait = ''; st = RUNNING; nextAt = clock();
    log({ kind: 'start', n: queue.length });
    return status();
  }
  function pause() { if (st === RUNNING) { st = PAUSED; log({ kind: 'pause' }); } return status(); }
  function resume() { if (st === PAUSED) { st = RUNNING; nextAt = clock(); blockedAccount = ''; lastErr = ''; log({ kind: 'resume' }); } return status(); }
  function stop() { if (st === RUNNING || st === PAUSED) { st = STOPPED; log({ kind: 'stop', done: i, counters }); } return status(); }
  function reset() { st = IDLE; queue = []; i = 0; counters = { sent: 0, held: 0, failed: 0, skipped: 0, capped: 0, dry: 0 }; lastErr = ''; blockedAccount = ''; wait = ''; return status(); }

  // daily cap and group memory, read from the store unless a test injects its own
  const usedToday = (accountId, t) => (dailyUsed ? dailyUsed(accountId, t) : groups.daily(getData(), accountId, t));
  const countOne = (accountId, t) => (opts_bump ? opts_bump(accountId, t) : (() => { const d = getData(); const n = groups.bumpDaily(d, accountId, t); saveData(d); return n; })());
  const whySkip = (groupId) => (opts_skip ? opts_skip(groupId) : groups.skipReason(getData(), groupId));
  const remember = (groupId, result, t) => (opts_record ? opts_record(groupId, result, t) : (() => { const d = getData(); groups.record(d, groupId, result, t); saveData(d); })());

  async function tick() {
    if (st !== RUNNING) return status();
    const t = clock();
    const win = sched.inWindow(settings().window, t);
    if (!win.ok) { wait = win.reason; return status(); }
    wait = '';
    if (pausedUntil && t < pausedUntil) return status();
    if (pausedUntil && t >= pausedUntil) { pausedUntil = 0; nextAt = t; }
    if (t < nextAt) return status();
    if (i >= queue.length) { st = IDLE; log({ kind: 'finish', counters }); return status(); }
    let item = queue[i];
    if (item.state === 'held') { i++; return tick(); }
    // groups we already know about, and accounts that hit their number for today
    for (;;) {
      if (!item) { st = IDLE; log({ kind: 'finish', counters }); return status(); }
      const why = whySkip(item.groupId);
      if (why) {
        item.state = 'skipped'; item.why = why; counters.skipped++;
        log({ kind: 'post', accountId: item.accountId, groupId: item.groupId, group: item.groupName, result: 'skipped', error: why });
        i++;
      } else {
        const cs = settings().dailyCapPerAccount;
        const cap = cs == null || cs === '' ? 100 : (Number(cs) || 0);   // default 100 a day per account
        if (cap > 0 && usedToday(item.accountId, t) >= cap) {
          item.state = 'capped'; item.why = 'وصل حد اليوم للأكونت (' + cap + ').';
          counters.capped++;
          log({ kind: 'post', accountId: item.accountId, groupId: item.groupId, group: item.groupName, result: 'capped', error: item.why });
          i++;
        } else break;
      }
      item = queue[i];
    }
    const s = settings();
    const everyMin = Number(s.pauseEveryMin) || 0, forMin = Number(s.pauseForMin) || 0;
    if (everyMin > 0 && forMin > 0 && counters.sent > 0 && counters.sent % everyMin === 0 && counters.sent !== lastRestSent) {
      lastRestSent = counters.sent;
      pausedUntil = t + forMin * 60000; log({ kind: 'rest', until: pausedUntil });
      return status();
    }
    item.tries++;
    let r;
    try { r = await post({ accountId: item.accountId, groupId: item.groupId, groupName: item.groupName, groupUrl: item.groupUrl, pageId: item.pageId }); }
    catch (e) { r = { ok: false, error: String(e && e.message || e), hold: false }; }
    if (r && r.signedOut) {
      // the account is signed out: stop the whole run here instead of burning through
      // the remaining groups and reporting them as failures
      item.tries--; st = PAUSED; blockedAccount = item.accountId;
      lastErr = r.error || 'الأكونت خرج من الحساب. سجّل الدخول وكمّل.';
      log({ kind: 'signedout', account: item.accountId });
      return status();
    }
    if (r && r.ok && r.dry) { item.state = 'dry'; item.err = 'تشغيل تجريبي: مفيش نشر فعلي.'; counters.dry = (Number(counters.dry) || 0) + 1; }   // a rehearsal teaches nothing
    else if (r && r.ok) { item.state = 'done'; item.err = (r && r.note) || ''; counters.sent++; countOne(item.accountId, t); }
    else if (r && r.hold) { item.state = 'held'; item.err = r.error || ''; counters.held++; lastErr = r.error || ''; }
    else if (r && r.skip) { item.state = 'skipped'; counters.skipped++; }
    else { item.state = 'failed'; item.err = (r && r.error) || 'فشل بدون سبب مسجّل.'; counters.failed++; lastErr = (r && r.error) || ''; }
    if (item.state !== 'skipped' && item.state !== 'dry') remember(item.groupId, item.state, t);
    log({ kind: 'post', accountId: item.accountId, groupId: item.groupId, group: item.groupName, result: item.state, error: (r && r.error) || '' });
    i++;
    nextAt = clock() + gapMs(item);
    return status();
  }
  return { start, pause, resume, stop, reset, tick, status, plan: () => queue.slice() };
}
module.exports = { createEngine, plan, IDLE, RUNNING, PAUSED, STOPPED };
