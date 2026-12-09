const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const def = { accounts: [], groups: [], content: [], runs: [], log: [], settings: { pauseEveryMin: 4 } };
let cache = null;
function file() { const d = app.getPath('userData'); try { fs.mkdirSync(d, { recursive: true }); } catch (e) {} return path.join(d, 'data.json'); }
function get() {
  if (cache) return cache;
  try { cache = Object.assign({}, def, JSON.parse(fs.readFileSync(file(), 'utf8'))); } catch (e) { cache = JSON.parse(JSON.stringify(def)); }
  return cache;
}
function save(d) { cache = d; try { fs.writeFileSync(file(), JSON.stringify(d, null, 2)); } catch (e) {} return true; }
function logAdd(entry) { const d = get(); d.log.unshift(Object.assign({ ts: Date.now() }, entry)); d.log = d.log.slice(0, 800); save(d); return d.log[0]; }
module.exports = { get, save, logAdd };
