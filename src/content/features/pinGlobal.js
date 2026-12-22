/**
 * pinGlobal.js
 * ============================================================================
 * CSS-driven features — GLOBAL pin appearance ("оформление пинов").
 *
 * Shared home for EVERY tweak that affects how pins look. features/index.js
 * collects this module automatically (`import * as pinGlobal`), so it becomes
 * the "Pins" group in the popup: to add a feature just `export const` a config
 * object with a unique `id` below and add the matching rules (scoped to its
 * `htmlClass`) to src/content/styles/master.css — no other file changes.
 *
 * Current features:
 *   hidePinHeader → html.pt-hide-pin-header        (Hide header info: type chip + carousel counter)
 *   hidePinHover  → html.pt-hide-pin-hover         (Hide hover info: quick-save + hover UI)
 *   hidePinMenu   → html.pt-hide-pin-menu-footer   (Hide menu: "⋯" more-options menu + interactions)
 * ============================================================================
 */

export const hidePinHover = {
  id: 'hidePinHover',
  title: 'Hide hover info',
  type: 'css',
  htmlClass: 'pt-hide-pin-hover',
  defaultValue: false,
  description: 'Hides the pin hover UI',
};


export const hidePinMenu = {
  id: 'hidePinMenu',
  title: 'Hide menu',
  type: 'css',
  htmlClass: 'pt-hide-pin-menu-footer',
  defaultValue: false,
  description: 'Hides "more options" menu and interactions on pins',
};

export const hidePinHeader = {
  id: 'hidePinHeader',
  title: 'Hide header info',
  type: 'css',
  htmlClass: 'pt-hide-pin-header',
  defaultValue: false,
  description: 'Hides video timer and counter on carousel pins',
};