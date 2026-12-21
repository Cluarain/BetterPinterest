# BetterPinterest

A modular browser extension (Manifest V3) for Chromium and Firefox that tweaks
the Pinterest interface through a popup with toggles. No account, no bundler
or compiler, no telemetry — just load it and flip the switches you want.

## What it does

Toggles are grouped in the popup by what they affect:

| Group | Toggle | Effect |
| --- | --- | --- |
| Theme | **Dark mode** | Minimal dark theme (`html.pt-dark`) |
| Bars & Panels | **Hide left menu** | Collapses the sidebar navigation |
| Bars & Panels | **Hide search bar** | Removes the top search input |
| Bars & Panels | **Hide tabs bar** | Hides the tabs bar on the home feed |
| Pins | **Hide pin menu** | Hides the "⋯" more-options menu on pins |
| Feed & Media | **Media autoplay** | Restarts muted looping playback of feed videos/GIFs |

Every group header also carries a master switch that flips all toggles in its
group at once (it shows a "mixed" state while only some of them are on).

State persists per-browser in `browser.storage.local` (the promise-based
WebExtension API; Chromium's `chrome.*` is aliased to it by the shared
namespace shim), so your toggles survive reloads and restarts.

## How it works (short version)

1. **State** lives in `browser.storage.local` (single source of truth).
2. **CSS does the styling.** One master stylesheet is injected once;
   toggling a feature only adds/removes a class on `<html>`. No flicker.
3. **JS stays tiny.** Only features that need real logic run JavaScript;
   everything else is pure CSS.

## Install (dev mode)

1. Clone the repository and enter its folder:

   ```bash
   git clone https://github.com/Cluarain/better-pinterest.git
   cd better-pinterest
   ```

   (Alternatively, download the ZIP from GitHub and extract it.)

2. Open `chrome://extensions`
3. Enable **Developer mode** (top right)
4. **Load unpacked** → select the cloned `better-pinterest` folder
5. Open `https://www.pinterest.com`, click the toolbar icon, flip a toggle.

### Firefox

The same codebase runs in Firefox 142+; Firefox needs a generated copy because
Chromium and Firefox require different MV3 background declarations (Chromium
rejects `background.scripts`, Firefox has no `background.service_worker`):

1. Build the Firefox copy (plain Node, no dependencies):

   ```bash
   node scripts/build-firefox.mjs
   ```

   This writes `dist/firefox/` with a Firefox manifest (`background.scripts` +
   browser metadata). Re-run it after pulling changes.
2. Open `about:debugging#/runtime/this-firefox`
3. Click **Load Temporary Add-on…**
4. Select `dist/firefox/manifest.json`
5. Open `https://www.pinterest.com`, click the toolbar icon, flip a toggle.

A temporary add-on is removed when Firefox closes. For a persistent install,
use the signed `.xpi` from a GitHub Release (AMO signing), or package/sign
`dist/firefox/` through [addons.mozilla.org](https://addons.mozilla.org/developers/)
(AMO requires the listed `browser_specific_settings.gecko.id`). During
development run `web-ext run --source-dir dist/firefox`.

## Releases (ready-made packages)

Every `v*` tag pushed to GitHub triggers
[`.github/workflows/release.yml`](.github/workflows/release.yml), which builds
both browser packages and attaches them to the GitHub Release:

| Asset | What it is | How to use |
| --- | --- | --- |
| `betterpinterest-chrome-v<version>.zip` | Chromium MV3 package (`background.service_worker`) | Upload to the Chrome Web Store, or unzip and **Load unpacked** |
| `betterpinterest-firefox-v<version>.zip` | Firefox MV3 package (`background.scripts`) | Submit to addons.mozilla.org, or unzip and load `manifest.json` as a temporary add-on |
| `betterpinterest-firefox-signed-v<version>.xpi` | AMO-signed Firefox package (produced when the `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET` repository secrets are configured) | Open with Firefox (or drag into a Firefox window) to install persistently |

Local packaging (same script as CI):

```bash
node scripts/package.mjs          # writes artifacts/*.zip + dist/{chrome,firefox}/
node scripts/package.mjs --tag v0.4.0   # also checks the tag matches manifest version
```

To cut a release: bump `version` in `manifest.json`, commit, then
`git tag vX.Y.Z && git push origin vX.Y.Z`. The workflow checks that the tag
matches the manifest version, packages both targets, optionally signs the
Firefox build through AMO, and creates/updates the GitHub Release.

## Notes / limitations

- `darkMode` is intentionally minimal (base rules only).
- `mediaAutoplay` is best-effort: browsers block unmuted autoplay, so videos
  are forced to `muted` + `loop`. On Chromium the page's `pause()` is patched
  directly; on Firefox content scripts run in an isolated sandbox, so the
  extension re-plays on the media `pause` event and via its 600 ms heartbeat
  instead.
- Pinterest re-rolls generated CSS class names on every deploy, so selectors
  are based on stable attributes (`data-test-id`, `aria-label`, roles).

## Development

Working on the code, adding features, or using an AI agent on this repo? See
**[README.DEV.md](./README.DEV.md)** — architecture, project structure, guides,
and debugging notes for developers and agents.

