# wm4u-updates

Update manifests and release payloads for the WM4U desktop programs.

Each program has one manifest at the repo root: barq.json, sada.json, fbhub.json, rasel.json.
The installed app reads it over https, compares its own version, downloads `url`, checks `size`
and `sha256`, unpacks the zip, checks the package.json version inside it, then swaps itself.

Layout (one folder per version, never overwritten):
- `<product>.json` - the manifest the installed app reads. Only this file changes between releases.
- `releases/<product>/<version>/app.zip` - the payload the updater downloads and verifies.
- `releases/<product>/<version>/setup.zip` - the full package for a fresh install.

Rules:
- Never edit or replace a published `app.zip`. raw.githubusercontent.com caches a path for minutes,
  so a replaced file keeps serving the old bytes while the manifest already names the new hash.
- A new release is a new version folder, a new `version` in the manifest, and a new `sha256`.
- `url` and `mirror` must stay on https and on raw.githubusercontent.com / cdn.jsdelivr.net.
