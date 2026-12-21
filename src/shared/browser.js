/**
 * browser.js
 * ============================================================================
 * Cross-browser WebExtension API namespace.
 *
 *   - Firefox exposes the promise-based `browser.*` namespace.
 *   - Chromium exposes the promise-based `chrome.*` namespace in MV3
 *     (Chrome 148+ also ships `browser`, aliasing the same APIs).
 *
 * Always import `browser` from here instead of touching `chrome.*` directly:
 * Firefox's `chrome` namespace is callback-based, so `await chrome.storage...`
 * or `await chrome.tabs...` silently yields `undefined` there.
 *
 * The content-script entry point (src/content/index.js) is a classic script and
 * cannot import this module before bootstrap; it uses the same one-line
 * fallback inline (`globalThis.browser ?? globalThis.chrome`).
 * ============================================================================
 */

/** Promise-based WebExtension API namespace (Firefox `browser`, Chrome `chrome`). */
export const browser = globalThis.browser ?? globalThis.chrome;
