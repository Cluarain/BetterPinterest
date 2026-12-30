# BetterPinterest — Development Guide

Technical documentation for developers and AI agents working on this repo.
For the project overview and user installation, see [README.md](./README.md).

## Architecture principles

1. **State** lives in `browser.storage.local` (single source of truth; see
   Cross-browser notes below).
2. **CSS does the styling.** One master stylesheet is injected once
   (`<style id="pt-master-styles">`); toggling a CSS feature only adds/removes
   a class on `<html>` (`pt-dark`, `pt-hide-search`, ...). No `insertCSS` per
   toggle, no flicker. JS features (media/carousel autoplay) may still touch
   the elements they control directly — e.g. forcing `muted`/`loop`/`autoplay`
   on `<video>` elements or clicking carousel dots.
3. **JS stays focused.** Only features that need real logic subclass
   `BaseFeature`; the shared `FeatureRegistry` handles init / enable / disable /
   revert.

There is **no bundler/compiler**: the content script uses dynamic `import()` of
ES modules directly from `src/`. Chromium loads the repo root as-is; Firefox
uses a generated copy (`dist/firefox/`) from the dependency-free
`scripts/build-firefox.mjs` only because the background declaration differs.

## Cross-browser notes (Chromium + Firefox)

- **`browser` namespace shim** — `src/shared/browser.js` exports
  `globalThis.browser ?? globalThis.chrome`. Firefox's `chrome.*` is
  callback-based (`await chrome.storage.local.get()` yields `undefined`), so
  every ES module imports `browser` from the shim instead of using `chrome.*`
  directly. The classic content-script entry (`src/content/index.js`) uses the
  same one-line fallback inline because it cannot use static imports.
- **Per-browser background manifest** — `manifest.json` (repo root, used by
  Chromium) declares `background.service_worker` only. Chromium MV3 rejects
  `background.scripts` (`'background.scripts' requires manifest version of 2 or
  lower`), while Firefox has no `background.service_worker` and runs
  `background.scripts` with `"type": "module"` as a non-persistent event page.
  `scripts/build-firefox.mjs` copies the extension to `dist/firefox/` and swaps
  only the `background` key; both manifests load the same
  `src/background/service-worker.js` as an ES module. Re-run the script after
  editing manifest or source files.
- **Firefox metadata** — `browser_specific_settings.gecko` carries the add-on
  `id`, `strict_min_version` (142.0 — first version where
  `data_collection_permissions` is supported on both desktop and Android),
  and `data_collection_permissions` (`none`; required by AMO since Firefox 140,
  ignored by Chromium). Chrome ignores the whole `browser_specific_settings`
  key.
- **Xray isolated world** — Firefox content scripts cannot monkey-patch page
  JS prototypes (`HTMLMediaElement.prototype.pause` only affects the content
  script's wrapper). `mediaAutoplay` therefore also listens for the capture
  `pause` event and relies on its heartbeat; DOM/CSS features behave the same.
- **CSS** — `master.css` / `popup.css` use CSS nesting, `:has()`, and alt text
  in `content` (all supported in Firefox 142+). `scrollbar-width: thin` covers
  Firefox where `::-webkit-scrollbar` does not apply. When adding a new imported module,
  remember `web_accessible_resources` (Firefox enforces it for dynamic
  imports from `moz-extension://` URLs too).

## Project structure

```text
├── manifest.json               # MV3 config for Chromium (content + popup + SW)
├── .github
│   └── workflows
│       └── release.yml         # tag v* -> build zips, sign (optional), GitHub Release
├── scripts
│   ├── build-firefox.mjs       # copies to dist/firefox/ with background.scripts
│   └── package.mjs             # build Chrome + Firefox zips into artifacts/
└── src
    ├── shared
    │   └── browser.js          # cross-browser `browser` namespace shim
    ├── background
    │   └── service-worker.js   # seeds defaults; message-routing extension point
    ├── content
    │   ├── index.js            # entry point: injects styles, boots registry
    │   ├── core
    │   │   ├── registry.js     # BaseFeature / CssFeature / FeatureRegistry
    │   │   ├── storage.js      # promise wrapper for browser.storage.local
    │   │   └── observer.js     # MutationObserver wrapper (rAF batching)
    │   ├── features
    │   │   ├── index.js        # catalogue + FEATURE_GROUPS + DEFAULT_STATE
    │   │   ├── darkMode.js     # CSS  → html.pt-dark
    │   │   ├── bars.js         # CSS  → bar features (auto-collected)
    │   │   ├── pinGlobal.js    # CSS  → global pin appearance (auto-collected)
    │   │   ├── mediaAutoplay.js # JS   → GIF / video / carousel autoplay (3 toggles)
    │   │   └── autoScroll.js   # JS   → auto scroll (currently commented out in index.js)
    │   └── styles
    │       └── master.css      # visual rules, scoped to html classes (+ popup theme)
    └── popup
        ├── popup.html          # control panel markup
        ├── popup.css           # toggle switch styles
        └── popup.js            # renders toggles + group master switches, writes storage, sends messages
```

## Data flow

1. User clicks a toggle in the popup.
2. `popup.js` writes `browser.storage.local` and sends a `PT_TWEAKER_TOGGLE`
   message to the background worker (routing / logging extension point).
3. Content scripts receive the change via `browser.storage.onChanged` (and, as a
   redundant path, the runtime message) and call `registry.apply(id, enabled)`.
4. CSS features: the registry adds/removes the html class — `master.css` does
   the rest. JS features: `feature.enable()` / `feature.disable()` run.
5. On reload, `content/index.js` reads storage once and re-applies everything.

## How to add a CSS toggle (3 steps — no core changes)

1. **`src/content/styles/master.css`** — add rules scoped to a new html class:
   ```css
   html.pt-hide-comments [data-test-id="comments"] { display: none !important; }
   ```
2. **`src/content/features/myFeature.js`** — declare the config:
   ```js
   export const myFeature = {
     id: 'myFeature',
     title: 'Hide Comments',
     type: 'css',
     htmlClass: 'pt-hide-comments',
     defaultValue: false,
     description: 'Hides the comment section.',
   };
   ```
3. **`src/content/features/index.js`** — import it and add it to the matching
   group in `FEATURE_GROUPS` (both the popup sections and the flat `FEATURES`
   list are derived from it).

   > **Bar / pin features skip step 3.** Export the config from `bars.js` or
   > `pinGlobal.js` instead of a new file — `index.js` collects those modules
   > automatically (`import * as bars` / `import * as pinGlobal`), so the new
   > toggle appears in its group as soon as the file is saved.

Done: the registry, popup, storage seeding and content bootstrap pick it up
automatically.

**Checklist after adding a feature file:**

- Module added to `web_accessible_resources` in `manifest.json` (every
  imported module must be listed — see "Notes / limitations").
- `defaultValue` seeds correctly on a fresh install.
- Toggle appears in the popup and persists across a reload.

## How to add a JS feature

Subclass `BaseFeature` (see `mediaAutoplay.js` as a full example), implement
`init()` / `onEnable()` / `onDisable()`, and register the instance in
`src/content/features/index.js`. Use `DomObserver` instead of raw
`MutationObserver` for anything that watches Pinterest's feed.

```js
export class MyFeature extends BaseFeature {
  init() { this.observer = new DomObserver(); /* ... */ }
  onEnable() { /* apply */ }
  onDisable() { /* revert */ }
}
```

## How to add a feature setting (non-boolean option)

Declare a `settings` array on the config; the popup renders a control per
setting and the registry persists it under the storage key
`<featureId>.<settingId>` (`settingKey()` / `parseSettingKey()` in
`core/registry.js`):

```js
export const myFeature = {
  id: 'myFeature',
  // ...
  settings: [
    {
      id: 'speed',
      label: 'Scroll speed',
      type: 'select',
      defaultValue: 'normal',
      options: [
        { value: 'slow', label: 'Slow' },
        { value: 'normal', label: 'Normal' },
      ],
    },
  ],
};
```

Read the current values from `this.settingValues` in `onEnable()` and react to
live changes in the `onSettings(settings)` hook. Number settings render inline
on the feature's toggle row; `select` settings render on their own row below.
Nothing else needs to change: `DEFAULT_STATE`, the popup control, the storage
key and the change-routing in `content/index.js` are all derived from the
schema.

## Group master switches (popup)

Every group header in the popup with 2+ features carries a master switch that
toggles all of the group's features at once. It owns **no storage key** — its
visual state is derived from the group's feature switches:

| Group state | Master switch |
| --- | --- |
| every feature on | checked |
| every feature off | unchecked |
| mixed | indeterminate (thumb centred) |

Visually the switch is the first row of the group's card — a tinted header
band with an "All" caption — so the box of toggles it controls is the one
directly beneath it.

Clicking it writes one boolean per feature (bare `<featureId>` keys), exactly
like flipping the individual toggles by hand — the content script, registry
and storage schema need no changes for it.

## Selector maintenance (important)

Pinterest re-rolls generated CSS class names on every deploy. Prefer
`data-test-id`, `aria-label`, roles, or stable structural patterns (`#ids`,
`:has(...)`) — never generated classes like `.xyz123`.

The rules in `master.css` and the selector tables in `mediaAutoplay.js`
(`GIF_SELECTORS`, `MEDIA_SELECTORS`, `CAROUSEL_SELECTORS`) target selectors
observed in Pinterest markup, with legacy hooks kept as fallbacks where they
are cheap and safe. When a toggle stops working, re-check those tables and the
matching `master.css` block first; unused/candidate hooks are kept as comments
beside the rule they replace.

Stable hooks observed in the 2026-12 feed markup:

- pin card root — `[data-test-pin-id]` on the card wrapper (legacy:
  `[data-test-id="pin"]`, signed-out/gated feed: `[data-test-id="gated-pin-rep"]`);
  the card itself is `[aria-label="Pin card"]`.
  Keep it 1:1 per pin (`mediaAutoplay.js` walks pins with `querySelectorAll`).
- pin hover — `[data-test-id="quick-save-button"]` (Hide hover info); the
  hover/menu layer keys off `[data-test-id="proactive-outreach-flyout"]` and
  structural `[aria-label="Pin card"]` descendants (Hide menu). Semantic
  candidates `[aria-label="More actions"]` / `button[aria-haspopup="true"]`
  are noted for future rules; hashed `data-test-id`s such as `nvj6e6jt` are
  not used.
- pin header info — `[data-test-id="carousel-badge"]`,
  `[data-test-id="carousel-pin"]>div>div.box_k` and
  `[data-test-id="PinTypeIdentifier"]` (Hide header info).
- carousel slides/dots — slides `[data-test-id^="carousel-swiper-"]`; dots row
  `[data-test-id="carousel-ellipsis"]` with `[role="button"]` items carrying
  `aria-label="Go to slide N of M"`; `autoSwipe()` clicks the next dot first
  and falls back to editing the shared slide transform.
- video pin until `<video>` mounts — poster image
  `img[src*="/videos/"]` (plus `srcset`/`data-src*` variants; legacy:
  `[data-test-id$="-vp"]` placeholder + `[data-test-id="PinTypeIdentifier"]`
  duration chip).
- mounted player — `[data-test-id="web-video-player"]` / `.player_1r video`.
- GIF pins — `img[src*=".gif"]` variants (`src`, `srcset`, `data-src*`).

Avoid matching hashed per-deploy test-ids (`wbhavp9m`, `ztf5kdsr`, `nvj6e6jt`,
`w3cmzgvh`, ...) in new rules. A few structural `:nth-child(2)` fallbacks
remain in `master.css` for hover/menu panels where no semantic hook has been
found yet — replace them with semantic attributes as soon as one is available.

## Local dev install

- **Chrome / Edge:** open `chrome://extensions` (or `edge://extensions`), enable
  **Developer mode**, click **Load unpacked**, select the repository root
  (`manifest.json` is there).
- **Firefox:** run `node scripts/build-firefox.mjs`, open
  `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…**,
  select `dist/firefox/manifest.json` (or run
  `web-ext run --source-dir dist/firefox`).

## Release & packaging

### Trigger a release

A normal push to `main` does **not** run the release workflow — it only runs
when a tag starting with `v` is pushed, and the tag must match `manifest.json`'s
`version`:

```bash
# 1. bump "version" in manifest.json, commit, and push to main
# 2. tag the commit with the matching manifest version, then push that tag
VERSION=$(node -p "require('./manifest.json').version")
git tag "v$VERSION"
git push origin "v$VERSION"
```

Then watch **GitHub → Actions → Release**. When the run finishes, open
**GitHub → Releases** — the workflow publishes the Chrome zip, the Firefox zip
and (when AMO secrets are configured) the signed Firefox `.xpi`.

- **Local package:** `node scripts/package.mjs [--tag vX.Y.Z]` (no npm
  dependencies; uses `tar.exe` on Windows and `zip` on Linux/macOS). Outputs
  `dist/chrome/`, `dist/firefox/` and `artifacts/betterpinterest-{chrome,firefox}-v<version>.zip`.
  With `--tag`, the script fails if the tag differs from `manifest.json`'s
  `version`.
- **CI release:** pushing a `v*` tag runs `.github/workflows/release.yml`:
  packages both browsers, runs `web-ext sign --channel unlisted` when the
  repository secrets `WEB_EXT_API_KEY` / `WEB_EXT_API_SECRET` are present
  (rename the resulting `.xpi` to
  `betterpinterest-firefox-signed-v<version>.xpi`), uploads workflow artifacts,
  and creates or updates the GitHub Release with every file from `artifacts/`.
  Without the secrets the release still succeeds with the two unsigned zips.
  The workflow requests `permissions: contents: write`; if publishing the
  release fails with a 403, enable **Settings → Actions → General → Workflow
  permissions → Read and write permissions** for the repository.
  Do not re-push/move an already-published tag after a successful AMO signing:
  AMO rejects the same version twice — bump the version and tag instead.
- **AMO notes:** the signed `.xpi` is what regular Firefox installs
  persistently; unlisted signing allows self-distribution. AMO rejects
  re-uploading the same version, so bump `manifest.json` before each release.
  The dynamic `import(runtime.getURL(...))` warnings from `web-ext lint` are
  expected (`UNSAFE_VAR_ASSIGNMENT`), not errors.
- **Chrome notes:** `.zip` is what the Chrome Web Store accepts for upload.
  Unpacked loading works only with developer mode; self-hosted `.crx` installs
  are restricted to managed/enterprise environments.

## Debugging

> All tips below assume the Pinterest tab with DevTools open.

- The Elements panel / page console show `<html data-pt-tweaker="ready">`
  and `data-pt-state='{"darkMode":true,...}'` — whether the content script
  booted and which state it applies. These are plain DOM attributes, so they
  are visible from the page console, unlike `window.__ptTweaker` (an
  isolated-world global that reads `undefined` in the default console context).
- Bootstrap logs use `console.info` — visible without enabling "Verbose".
- Toggle a feature live from the page console:
  `document.dispatchEvent(new CustomEvent('pt-tweaker:toggle', { detail: { id: 'darkMode', enabled: true } }))`
- After editing content scripts, reload the extension at `chrome://extensions`
  (Chromium) or `about:debugging#/runtime/this-firefox` (Firefox) and refresh
  the Pinterest tab (content scripts don't hot-reload).

## Notes / limitations

- `darkMode` overrides Pinterest's sema color variables (surfaces, text,
  icons, borders, shadows) plus a few targeted component rules; its palette is
  currently hard-coded in `master.css`.
- `autoScroll.js` is kept in the tree but commented out in
  `features/index.js`, so it is not registered in the popup or content
  registry.
- `mediaAutoplay` is best-effort: browsers block unmuted autoplay, so videos
  are forced to `muted` + `loop`; GIF pins keep the previous `src`/`srcset` in
  data attributes so disabling the toggle restores the static thumbnail.
- No build step: the content script uses dynamic `import()` of ES modules.
  Every imported module is listed under `web_accessible_resources` in
  `manifest.json` — keep that list in sync when adding feature files.

