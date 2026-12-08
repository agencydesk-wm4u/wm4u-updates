# wm4u-updates

Update manifests and release payloads for the WM4U desktop programs.

Each program has one manifest at the repo root: barq.json, sada.json, fbhub.json, rasel.json.
The app reads it over https, compares its own version, downloads the payload from url, checks
size and sha256, unpacks it, checks the package.json version inside, then swaps itself.

Layout:
- <product>.json - the manifest the installed app reads.
- releases/<Product>-<version>-app.zip - the app payload the updater downloads and verifies.
- releases/<Product>-<version>-setup.zip - the full package for a fresh install.

Never edit a published payload. Every release is a new file with a new version in its name.
