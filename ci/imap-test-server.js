'use strict';
// A tiny IMAP4rev1 server for testing an inbox client on a machine with no real mailbox.
// Plain TCP only (the client opens a plain socket when the mailbox says imapPlain), one user,
// one mailbox (INBOX). Messages arrive through an HTTP control port so a test can inject them
// while the client is running.
//
//   node imap-test-server.js --imap 1143 --http 8081 --user test@example.com --pass test123
//
//   POST http://127.0.0.1:8081/add?kind=normal|dsn   -> adds one message, returns its uid
//   GET  http://127.0.0.1:8081/state                -> uids, flags, counts
const net = require('net');
const http = require('http');

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const IMAP_PORT = Number(arg('imap', 1143));
const HTTP_PORT = Number(arg('http', 8081));
const USER = arg('user', 'test@example.com');
const PASS = arg('pass', 'test123');

const msgs = [];           // { uid, flags:Set, raw:Buffer }
let nextUid = 101;
let logged = [];

function log(s) { const line = '[' + new Date().toISOString().slice(11, 19) + '] ' + s; logged.push(line); console.log(line); }

function normalMessage() {
  const id = '<msg-' + Date.now() + '@friend.example>';
  return Buffer.from([
    'From: "Sara Friend" <sara@friend.example>',
    'To: ' + USER,
    'Subject: تجربة الوارد',
    'Date: ' + new Date().toUTCString(),
    'Message-ID: ' + id,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'رسالة عادية من صديق. المفروض تظهر في الوارد ويطلع لها إشعار.'
  ].join('\r\n') + '\r\n', 'utf8');
}

function dsnMessage() {
  const id = '<dsn-' + Date.now() + '@mail.example>';
  const boundary = 'b1_' + Date.now();
  const body = [
    'From: Mail Delivery System <MAILER-DAEMON@mail.example>',
    'To: ' + USER,
    'Subject: Undelivered Mail Returned to Sender',
    'Date: ' + new Date().toUTCString(),
    'Message-ID: ' + id,
    'MIME-Version: 1.0',
    'Content-Type: multipart/report; report-type=delivery-status; boundary="' + boundary + '"',
    '',
    '--' + boundary,
    'Content-Type: text/plain; charset=utf-8',
    '',
    'This is the mail system. Your message could not be delivered.',
    '',
    '--' + boundary,
    'Content-Type: message/delivery-status',
    '',
    'Reporting-MTA: dns; mail.example',
    '',
    'Final-Recipient: rfc822; nobody@nowhere.invalid',
    'Action: failed',
    'Status: 5.1.1',
    'Diagnostic-Code: smtp; 550 5.1.1 <nobody@nowhere.invalid>: Recipient address rejected',
    '',
    '--' + boundary + '--',
    ''
  ].join('\r\n');
  return Buffer.from(body, 'utf8');
}

function addMessage(kind) {
  const raw = kind === 'dsn' ? dsnMessage() : normalMessage();
  const m = { uid: nextUid++, flags: new Set(), raw };
  msgs.push(m);
  log('added uid ' + m.uid + ' kind=' + kind + ' bytes=' + raw.length);
  return m.uid;
}

function headerFields(raw, fields) {
  const txt = raw.toString('utf8');
  const head = txt.split(/\r?\n\r?\n/)[0].split(/\r?\n/);
  const want = fields.map(f => f.toLowerCase());
  const out = [];
  let keep = false;
  head.forEach(line => {
    const m = line.match(/^([A-Za-z-]+):/);
    if (m) keep = want.indexOf(m[1].toLowerCase()) >= 0;
    if (keep) out.push(line);
  });
  return Buffer.from(out.join('\r\n') + '\r\n\r\n', 'utf8');
}

function bodyText(raw) {
  const txt = raw.toString('utf8');
  const i = txt.indexOf('\r\n\r\n');
  return Buffer.from(i >= 0 ? txt.slice(i + 4) : txt, 'utf8');
}

function seqOf(uid) { return msgs.findIndex(m => m.uid === uid) + 1; }

const server = net.createServer(sock => {
  sock.setEncoding('utf8');
  let buf = '';
  let authed = false;
  sock.write('* OK IMAP4rev1 test server ready\r\n');
  const send = s => sock.write(s);

  sock.on('data', chunk => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const sp = line.indexOf(' ');
      const tag = line.slice(0, sp);
      const rest = line.slice(sp + 1);
      const up = rest.toUpperCase();
      log('C: ' + line.slice(0, 120));

      if (/^CAPABILITY/i.test(up)) {
        send('* CAPABILITY IMAP4rev1 AUTH=PLAIN\r\n' + tag + ' OK CAPABILITY completed\r\n');
      } else if (/^NOOP/i.test(up)) {
        send(tag + ' OK NOOP completed\r\n');
      } else if (/^LOGIN/i.test(up)) {
        const m = rest.match(/^LOGIN\s+"([^"]*)"\s+"([^"]*)"/i);
        const u = m ? m[1] : '';
        const p = m ? m[2] : '';
        if (u === USER && p === PASS) { authed = true; send(tag + ' OK LOGIN completed\r\n'); }
        else send(tag + ' NO [AUTHENTICATIONFAILED] invalid credentials\r\n');
      } else if (!authed) {
        send(tag + ' BAD not authenticated\r\n');
      } else if (/^LIST/i.test(up)) {
        send('* LIST (\\HasNoChildren) "/" "INBOX"\r\n' + tag + ' OK LIST completed\r\n');
      } else if (/^SELECT|^EXAMINE/i.test(up)) {
        send('* ' + msgs.length + ' EXISTS\r\n* 0 RECENT\r\n* OK [UIDVALIDITY 1] UIDs valid\r\n* FLAGS (\\Seen)\r\n* OK [PERMANENTFLAGS (\\Seen)] limited\r\n');
        send(tag + ' OK [READ-WRITE] SELECT completed\r\n');
      } else if (/^UID SEARCH/i.test(up)) {
        let uids;
        if (/UID SEARCH UNSEEN/i.test(up)) uids = msgs.filter(m => !m.flags.has('\\Seen')).map(m => m.uid);
        else if (/UID SEARCH UID (\d+):\*/i.test(up)) {
          const from = Number(up.match(/UID SEARCH UID (\d+):\*/i)[1]);
          uids = msgs.filter(m => m.uid >= from).map(m => m.uid);
        } else uids = msgs.map(m => m.uid);
        send('* SEARCH' + (uids.length ? ' ' + uids.join(' ') : '') + '\r\n');
        send(tag + ' OK SEARCH completed\r\n');
      } else if (/^UID FETCH/i.test(up)) {
        const mUid = up.match(/UID FETCH\s+([\d,]+)/i);
        const ids = mUid ? mUid[1].split(',').map(Number) : [];
        ids.forEach(uid => {
          const m = msgs.find(x => x.uid === uid);
          if (!m) return;
          const seq = seqOf(uid);
          if (/HEADER\.FIELDS/i.test(up)) {
            const f = up.match(/HEADER\.FIELDS\s*\(([^)]*)\)/i);
            const fields = f ? f[1].trim().split(/\s+/) : ['FROM', 'SUBJECT', 'DATE'];
            const lit = headerFields(m.raw, fields);
            send('* ' + seq + ' FETCH (UID ' + uid + ' BODY[HEADER.FIELDS (' + fields.join(' ') + ')] {' + lit.length + '}\r\n');
            sock.write(lit);
            send(')\r\n');
          } else if (/BODY\.PEEK\[TEXT\]/i.test(up) || /BODY\[TEXT\]/i.test(up)) {
            const lit = bodyText(m.raw);
            send('* ' + seq + ' FETCH (UID ' + uid + ' BODY[TEXT] {' + lit.length + '}\r\n');
            sock.write(lit);
            send(')\r\n');
          } else {
            const lit = m.raw;
            send('* ' + seq + ' FETCH (UID ' + uid + ' BODY[] {' + lit.length + '}\r\n');
            sock.write(lit);
            send(')\r\n');
          }
        });
        send(tag + ' OK FETCH completed\r\n');
      } else if (/^UID STORE/i.test(up)) {
        const mUid = up.match(/UID STORE\s+([\d,]+)/i);
        const ids = mUid ? mUid[1].split(',').map(Number) : [];
        const add = /\+FLAGS/i.test(up);
        const remove = /-FLAGS/i.test(up);
        ids.forEach(uid => {
          const m = msgs.find(x => x.uid === uid);
          if (!m) return;
          if (add) m.flags.add('\\Seen');
          if (remove) m.flags.delete('\\Seen');
          send('* ' + seqOf(uid) + ' FETCH (UID ' + uid + ' FLAGS (' + Array.from(m.flags).join(' ') + '))\r\n');
        });
        send(tag + ' OK STORE completed\r\n');
      } else if (/^APPEND/i.test(up)) {
        const m = up.match(/\{(\d+)\}/);
        if (m) {
          const n = Number(m[1]);
          const wait = () => {
            if (Buffer.byteLength(buf, 'utf8') < n) { sock.once('data', wait); return; }
            const bytes = Buffer.from(buf, 'utf8').slice(0, n);
            buf = Buffer.from(buf, 'utf8').slice(n).toString('utf8');
            const mm = { uid: nextUid++, flags: new Set(['\\Seen']), raw: bytes };
            msgs.push(mm);
            send(tag + ' OK APPEND completed\r\n');
          };
          wait();
        } else send(tag + ' BAD APPEND needs a literal\r\n');
      } else if (/^LOGOUT/i.test(up)) {
        send('* BYE logging out\r\n' + tag + ' OK LOGOUT completed\r\n');
        sock.end();
      } else {
        send(tag + ' BAD unknown command\r\n');
      }
    }
  });
  sock.on('error', () => {});
});

server.listen(IMAP_PORT, '127.0.0.1', () => log('IMAP listening on 127.0.0.1:' + IMAP_PORT + ' user=' + USER));

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname === '/add') {
    const kind = u.searchParams.get('kind') || 'normal';
    const uid = addMessage(kind);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, uid, kind, total: msgs.length }));
    return;
  }
  if (u.pathname === '/state') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ total: msgs.length, msgs: msgs.map(m => ({ uid: m.uid, flags: Array.from(m.flags) })), log: logged.slice(-40) }));
    return;
  }
  res.writeHead(404); res.end('no');
}).listen(HTTP_PORT, '127.0.0.1', () => log('HTTP control on 127.0.0.1:' + HTTP_PORT));
