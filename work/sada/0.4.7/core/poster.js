// Posts one message into one Facebook group using the account's own browser profile.
// Everything Facebook-specific lives in SEL so it can be adjusted in one place when
// their markup changes. The caller supplies the window (already on the right profile).

const SEL = {
  composer: ['div[role="button"][aria-label*="اكتب"]', 'div[role="button"][aria-label*="Write"]', 'div[contenteditable="true"][role="textbox"]'],
  dialogBox: ['div[role="dialog"] div[contenteditable="true"]', 'div[role="dialog"] [contenteditable="true"]'],
  submit: ['div[role="dialog"] div[aria-label="نشر"]', 'div[role="dialog"] div[aria-label="Post"]', 'div[role="dialog"] div[role="button"][tabindex="0"]'],
  mediaBtn: {
    image: ['div[role="dialog"] [aria-label="صورة/فيديو"]', 'div[role="dialog"] [aria-label="Photo/video"]', 'div[role="dialog"] [aria-label*="صورة"]', 'div[role="dialog"] [aria-label*="Photo"]'],
    file: ['div[role="dialog"] [aria-label="ملف"]', 'div[role="dialog"] [aria-label*="ملف"]', 'div[role="dialog"] [aria-label*="Attach"]', 'div[role="dialog"] [aria-label*="file" i]']
  },
  fileInput: 'div[role="dialog"] input[type="file"]',
  approval: ['قيد المراجعة', 'Pending approval', 'في انتظار الموافقة', 'Your post is pending']
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitFor(win, selectors, timeoutMs, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const hit = await win.webContents.executeJavaScript(
      `(() => { const s = ${JSON.stringify(selectors)}; for (const q of s) { const el = document.querySelector(q); if (el) return q; } return ''; })()`
    );
    if (hit) return hit;
    await sleep(400);
  }
  throw new Error('مالقيتش ' + label + ' في الصفحة.');
}

async function clickFirst(win, selectors) {
  return win.webContents.executeJavaScript(
    `(() => { const s = ${JSON.stringify(selectors)}; for (const q of s) { const el = document.querySelector(q); if (el) { el.scrollIntoView({block:'center'}); el.click(); return q; } } return ''; })()`
  );
}

async function typeText(win, selectors, text) {
  return win.webContents.executeJavaScript(`(() => {
    const s = ${JSON.stringify(selectors)};
    let box = null;
    for (const q of s) { const el = document.querySelector(q); if (el) { box = el; break; } }
    if (!box) return false;
    box.focus();
    const t = ${JSON.stringify(text)};
    const sel = window.getSelection(); const r = document.createRange();
    r.selectNodeContents(box); r.collapse(false); sel.removeAllRanges(); sel.addRange(r);
    document.execCommand('insertText', false, t);
    box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: t }));
    return (box.textContent || '').trim().length > 0;
  })()`);
}

async function bodyHas(win, phrases) {
  return win.webContents.executeJavaScript(
    `(() => { const b = (document.body.innerText || ''); const p = ${JSON.stringify(phrases)}; return p.some(x => b.includes(x)); })()`
  );
}

// Puts a local file into the open composer. The file input is filled through the browser's
// debugger channel (a page script cannot set a file path), then we wait for the upload to finish:
// Facebook keeps the Post button disabled while a photo/video is still uploading.
async function setFiles(wc, selector, files, pick) {
  const dbg = wc.debugger;
  let attachedHere = false;
  try { if (!dbg.isAttached()) { dbg.attach('1.3'); attachedHere = true; } } catch (e) { throw new Error('مقدرتش أفتح قناة رفع الملف: ' + String((e && e.message) || e)); }
  try {
    const doc = await dbg.sendCommand('DOM.getDocument', { depth: -1, pierce: true });
    const all = await dbg.sendCommand('DOM.querySelectorAll', { nodeId: doc.root.nodeId, selector });
    const ids = (all && all.nodeIds) || [];
    if (!ids.length) return { ok: false, count: 0 };
    let chosen = ids[ids.length - 1];
    if (pick) {
      for (const id of ids) {
        const at = await dbg.sendCommand('DOM.getAttributes', { nodeId: id });
        const m = {}; for (let i = 0; i + 1 < (at.attributes || []).length; i += 2) m[at.attributes[i]] = at.attributes[i + 1];
        if (pick(m.accept || '')) { chosen = id; break; }
      }
    }
    await dbg.sendCommand('DOM.setFileInputFiles', { nodeId: chosen, files });
    return { ok: true, count: ids.length };
  } finally { if (attachedHere) { try { dbg.detach(); } catch (e) {} } }
}

async function attachMedia(win, media, timeoutMs, log) {
  const kind = media.kind === 'file' ? 'file' : 'image';       // photo and video share one button
  const acc = a => kind === 'file' ? !/image|video/i.test(a) || a === '' : (media.kind === 'video' ? /video/i.test(a) : /image/i.test(a)) || /image.*video|video.*image/i.test(a);
  let r = await setFiles(win.webContents, SEL.fileInput, [media.path], acc);
  if (!r.ok) {
    await clickFirst(win, SEL.mediaBtn[kind]);
    const t0 = Date.now();
    while (!r.ok && Date.now() - t0 < 6000) { await sleep(500); r = await setFiles(win.webContents, SEL.fileInput, [media.path], acc); }
  }
  if (!r.ok) throw new Error('مالقيتش خانة رفع ' + (kind === 'file' ? 'الملف' : 'الصورة/الفيديو') + ' في الجروب (ممكن الجروب مش بيسمح بالمرفقات).');
  log({ kind: 'poster', at: 'attach', file: media.name || media.path });
  // wait until the upload is done: Post button enabled and no progress bar inside the dialog
  const limit = media.kind === 'video' ? 240000 : 90000;
  const t1 = Date.now(); let calm = 0;
  while (Date.now() - t1 < limit) {
    const busy = await win.webContents.executeJavaScript(`(() => { const d = document.querySelector('div[role="dialog"]'); if (!d) return false; if (d.querySelector('[role="progressbar"]')) return true; const b = d.querySelector('div[aria-label="نشر"], div[aria-label="Post"]'); return !!(b && b.getAttribute('aria-disabled') === 'true'); })()`);
    calm = busy ? 0 : calm + 1;
    if (calm >= 3) return;
    await sleep(1000);
  }
  throw new Error('رفع الملف خد وقت أكتر من المسموح، مش هينشر.');
}

// Returns { ok, held, error, stage }
// post = { text, link, media: { path, name, kind } }. A link is typed under the text so Facebook shows its preview card.
async function postToGroup({ win, url, text, link = '', media = null, timeoutMs = 45000, log = () => {} }) {
  const stage = { at: 'open' };
  try {
    await win.loadURL(url);
    stage.at = 'composer';
    const composer = await waitFor(win, SEL.composer, timeoutMs, 'زرار الكتابة في الجروب');
    log({ kind: 'poster', at: 'composer', sel: composer });
    await clickFirst(win, [composer]);
    stage.at = 'dialog';
    const box = await waitFor(win, SEL.dialogBox, timeoutMs, 'خانة الكتابة');
    stage.at = 'type';
    const full = [String(text || '').trim(), String(link || '').trim()].filter(Boolean).join('\n\n');
    if (full) {
      const typed = await typeText(win, [box], full + (link ? ' ' : ''));
      if (!typed) throw new Error('الخانة ماقبلتش النص.');
    }
    if (link) { stage.at = 'preview'; await sleep(6000); }   // time for the link preview card to load
    if (media && media.path) { stage.at = 'attach'; await attachMedia(win, media, timeoutMs, log); }
    await sleep(800);
    stage.at = 'submit';
    const btn = await waitFor(win, SEL.submit, timeoutMs, 'زرار النشر');
    await clickFirst(win, [btn]);
    await sleep(3500);
    stage.at = 'verify';
    const snippet = String(text || '').trim().split(/\n/)[0].slice(0, 40);
    const t0 = Date.now();
    while (Date.now() - t0 < 12000) {
      if (await bodyHas(win, SEL.approval)) return { ok: false, held: true, error: 'البوست محتاج موافقة الأدمن، مش هيتكرر على الجروب ده.', stage: stage.at };
      const closed = await win.webContents.executeJavaScript(`(() => { const d = document.querySelector('div[role="dialog"]'); if (!d) return true; const st = getComputedStyle(d); return st.display === 'none' || st.visibility === 'hidden' || d.offsetParent === null; })()`);
      if (closed) {
        const shown = snippet ? await bodyHas(win, [snippet]) : false;
        return { ok: true, note: snippet && !shown ? 'الخانة قفلت، بس مش لاقي نص البوست في الصفحة.' : '', stage: stage.at };
      }
      await sleep(700);
    }
    return { ok: false, held: false, error: 'الخانة لسه مفتوحة بعد النشر، فمش متأكد إنه اتنشر.', stage: stage.at };
  } catch (e) {
    return { ok: false, held: false, error: String(e && e.message || e), stage: stage.at };
  }
}

module.exports = { postToGroup, setFiles, attachMedia, SEL };
