// What a group did last time. A group that held a post is never tried again;
// a group that failed repeatedly is skipped on its own, so a run does not spend
// its night walking into the same wall.
const MAX_FAILS = 3;

function dayKey(now) { const d = new Date(now); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
function all(d) { return d.groupStats || (d.groupStats = {}); }
function get(d, groupId) { return all(d)[groupId] || { posted: 0, held: 0, failed: 0, last: '', ts: 0, fails: 0 }; }

function record(d, groupId, result, now) {
  if (!groupId) return null;
  const g = get(d, groupId);
  g.ts = now == null ? Date.now() : now;
  g.last = String(result || '');
  if (result === 'done') { g.posted++; g.fails = 0; }
  else if (result === 'held') { g.held++; g.fails = 0; }      // held is a decision, not a failure
  else if (result === 'failed') { g.failed++; g.fails = (g.fails || 0) + 1; }
  all(d)[groupId] = g;
  return g;
}

// Why this group should be left alone, if it should.
function skipReason(d, groupId, maxFails) {
  const g = get(d, groupId);
  if (g.held > 0) return 'الجروب رفض البوست قبل كده، مش بنحاول تاني.';
  if ((g.fails || 0) >= (Number(maxFails) || MAX_FAILS)) return 'الجروب فشل ' + g.fails + ' مرات، بنسيبه.';
  return '';
}
function summary(d) {
  const m = all(d);
  const ids = Object.keys(m);
  return {
    groups: ids.length,
    posted: ids.filter(k => m[k].posted > 0).length,
    held: ids.filter(k => m[k].held > 0).length,
    skipped: ids.filter(k => skipReason(d, k)).length
  };
}

// How many posts an account has made today, for the daily cap.
function daily(d, accountId, now) {
  const s = d.counters || {};
  const key = dayKey(now == null ? Date.now() : now);
  if (s.date !== key) { d.counters = { date: key, byAccount: {} }; return 0; }
  return Number((s.byAccount || {})[accountId]) || 0;
}
function bumpDaily(d, accountId, now) {
  const n = daily(d, accountId, now);
  d.counters.byAccount[accountId] = n + 1;
  return n + 1;
}

module.exports = { record, get, skipReason, summary, daily, bumpDaily, MAX_FAILS, dayKey };
