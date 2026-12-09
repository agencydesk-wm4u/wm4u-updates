// When a run is allowed to post. Same idea as the sending window in Barq: the
// days and hours he is willing to have Sada posting, judged on his own clock.
function hhmm(v, fallback) {
  const m = String(v || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallback;
  return Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2]));
}
function inWindow(win, now) {
  if (!win || !win.on) return { ok: true, reason: '' };
  const d = new Date(now);
  const days = Array.isArray(win.days) && win.days.length ? win.days : [0, 1, 2, 3, 4];
  if (days.indexOf(d.getDay()) < 0) return { ok: false, reason: 'النهاردة مش من أيام النشر' };
  const cur = d.getHours() * 60 + d.getMinutes();
  const from = hhmm(win.from, 9 * 60), to = hhmm(win.to, 23 * 60);
  if (cur < from) return { ok: false, reason: 'قبل وقت النشر (' + String(win.from || '09:00') + ')' };
  if (cur >= to) return { ok: false, reason: 'بعد وقت النشر (' + String(win.to || '23:00') + ')' };
  return { ok: true, reason: '' };
}
// The first moment the window opens again, so the run can say "هيبدأ بكرة 9".
function nextOpen(win, now) {
  if (!win || !win.on) return now;
  const days = Array.isArray(win.days) && win.days.length ? win.days : [0, 1, 2, 3, 4];
  const from = hhmm(win.from, 9 * 60);
  const d = new Date(now);
  for (let add = 0; add < 8; add++) {
    const c = new Date(d.getTime());
    c.setDate(c.getDate() + add);
    if (days.indexOf(c.getDay()) < 0) continue;
    c.setHours(Math.floor(from / 60), from % 60, 0, 0);
    if (c.getTime() > now) return c.getTime();
  }
  return now;
}
module.exports = { inWindow, nextOpen, hhmm };
