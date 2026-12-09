// What gets posted. The user keeps a list of posts (text, optional link, optional file).
// Posts are used in order, one per post made, and wrap around: 1, 2, 3, 1, 2, 3 ...
// The cursor lives in the saved data so the rotation continues after a restart.
const path = require('path');

const IMG = /\.(jpe?g|png|gif|webp|bmp|heic)$/i, VID = /\.(mp4|mov|m4v|mkv|avi|webm|3gp)$/i;
function kindOf(file) { return IMG.test(file) ? 'image' : VID.test(file) ? 'video' : 'file'; }
function cleanLink(s) { const t = String(s || '').trim(); if (!t) return ''; return /^https?:\/\//i.test(t) ? t : 'https://' + t; }

// Usable posts only: something to say, a link, or a file.
function list(d) {
  const arr = Array.isArray(d.contents) ? d.contents : [];
  const out = arr.map(c => ({ id: c.id, text: String(c.text || '').trim(), link: cleanLink(c.link), media: c.media && c.media.path ? c.media : null }))
    .filter(c => c.text || c.link || c.media);
  if (!out.length) {
    const legacy = String(((d.settings || {}).postText) || '').trim();
    if (legacy) out.push({ id: 'legacy', text: legacy, link: '', media: null });
  }
  return out;
}
function pick(d) {
  const l = list(d);
  if (!l.length) return null;
  const idx = (Number(d.contentCursor) || 0) % l.length;
  return Object.assign({ index: idx, of: l.length }, l[idx]);
}
function advance(d) { d.contentCursor = (Number(d.contentCursor) || 0) + 1; return d.contentCursor; }

module.exports = { list, pick, advance, kindOf, cleanLink };
