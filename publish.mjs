#!/usr/bin/env node
// Publish one WM4U desktop program release.
//   node publish.mjs <product> <version> <payload-zip> [setup-zip]
//   GITHUB_TOKEN must be set (repo scope on the wm4u-updates repo).
// Steps: copy the payload to releases/<product>/<version>/app.zip, hash it, write <product>.json and a copy of it
// inside the version folder, commit both, push. The version-folder manifest is written here every time, never
// added afterwards, so releases/<product>/<version>/ always says which version it holds.
// Never reuse a version folder: raw.githubusercontent.com caches a path for minutes and would serve old bytes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const [, , product, version, payload, setup] = process.argv;
const notes = process.env.NOTES || '';
// The name shown in the app ("راسل", not the repo product id), when the caller supplies one.
const displayName = process.env.DISPLAY_NAME || product;
if (!product || !version || !payload) {
  console.error('usage: node publish.mjs <product> <version> <payload-zip> [setup-zip]');
  process.exit(1);
}
if (!/^\d+\.\d+\.\d+$/.test(version)) { console.error('version must look like 1.2.3'); process.exit(1); }

const root = path.dirname(new URL(import.meta.url).pathname);
const dir = path.join(root, 'releases', product, version);
const dest = path.join(dir, 'app.zip');
if (fs.existsSync(dest)) {
  console.error('refusing to overwrite ' + dest + ': pick a new version instead');
  process.exit(2);
}
fs.mkdirSync(dir, { recursive: true });
fs.copyFileSync(payload, dest);
// The setup zip travels with the payload, under the name people actually download.
if (setup) fs.copyFileSync(setup, path.join(dir, 'Rasel-Setup-' + version + '.zip'));

const buf = fs.readFileSync(dest);
const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
const base = 'https://raw.githubusercontent.com/agencydesk-wm4u/wm4u-updates/main/releases/' + product + '/' + version + '/app.zip';
const relPath = 'releases/' + product + '/' + version + '/app.zip';
const manifest = {
  product, name: displayName, version,
  published_at: new Date().toISOString(),
  notes,
  url: base,
  mirror: 'https://cdn.jsdelivr.net/gh/agencydesk-wm4u/wm4u-updates@main/releases/' + product + '/' + version + '/app.zip',
  size: buf.length,
  sha256
};
const run = (...a) => execFileSync('git', a, { cwd: root, stdio: 'inherit' });
const gitUser = ['-c', 'user.name=WM4U', '-c', 'user.email=updates@wemarketing4u.com'];
// 1) commit the payload on its own, so the mirror can be pinned to this exact commit
run(...gitUser, 'add', 'releases');
run(...gitUser, 'commit', '-qm', product + ' ' + version + ' payload');
const payloadCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim();
manifest.mirror = 'https://cdn.jsdelivr.net/gh/agencydesk-wm4u/wm4u-updates@' + payloadCommit + '/' + relPath;
// 2) the manifest points at that immutable commit, and the version folder gets its own copy in the same
// commit: the folder that holds the payload always states its version and hash, with no later manual step.
const body = JSON.stringify(manifest, null, 2) + '\n';
fs.writeFileSync(path.join(root, product + '.json'), body);
fs.writeFileSync(path.join(dir, product + '.json'), body);
run(...gitUser, 'add', product + '.json', 'releases');
run(...gitUser, 'commit', '-qm', product + ' ' + version + ' manifest');
const token = process.env.GITHUB_TOKEN;
if (!token) { console.error('GITHUB_TOKEN missing: files are committed locally, push skipped'); process.exit(3); }
run('push', '-q', 'https://x-access-token:' + token + '@github.com/agencydesk-wm4u/wm4u-updates.git', 'HEAD:main');
console.log(JSON.stringify(manifest, null, 2));
console.log('published. wait ~5 minutes, then confirm the raw manifest and payload hashes match before telling anyone.');
