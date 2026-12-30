/**
 * mediaAutoplay.js
 * ============================================================================
 * JS-driven feature — Media Autoplay + GIF Originals + Aggressive Autoplay Bypass.
 *
 * Разбито на три независимые под-фичи (все живут в этом файле):
 *
 *   GIF Autoplay   (htmlClass: `pt-autoplay-gif`)   → GifAutoplayFeature
 *     1. GIF pins that Pinterest serves as a static jpg with the original .gif
 *        in `srcset` — we swap `src` for the original and drop `srcset`.
 *
 *   Video Autoplay (htmlClass: `pt-autoplay-video`) → VideoAutoplayFeature
 *     1. Autoplay every <video> inside pins (muted + loop + playsinline).
 *     2. Force-reveal the "placeholders" — until the player is mounted,
 *        Pinterest renders only a poster image (new markup:
 *        i.pinimg.com/videos/…; legacy: a `-vp` placeholder) and never
 *        creates a <video>. We dispatch synthetic pointer/mouse events into
 *        the center of the pin so Pinterest injects the <video>, and the
 *        MutationObserver autoplays it right away.
 *     3. Aggressive autoplay bypass — overrides HTMLMediaElement.prototype.pause,
 *        force-plays every feed video that is ≥15% visible, keeps muted/loop/
 *        playsinline pinned via MutationObserver, and runs a 600 ms heartbeat
 *        so videos keep playing even if Pinterest tries to pause them. Open
 *        closeup pins are excluded so the user keeps full player control.
 *
 *   Carousel Autoplay (htmlClass: `pt-autoplay-carousel`) → CarouselAutoplayFeature
 *     1. Advances carousel pins one slide forward (wraps last→first) on a
 *        timer — the interval is a user setting (0.1–1000 s number input).
 *        Clicks the next carousel dot when dots exist (letting Pinterest keep
 *        its own state in sync) and falls back to editing the slide transform.
 *     2. Each pin keeps its own randomized schedule (±50% jitter + staggered
 *        start) so visible carousels don't swipe in lockstep.
 *
 * Performance:
 *   - Every element is processed at most once (data marker).
 *   - IntersectionObserver defers work until the element enters the viewport.
 *   - MutationObserver only walks the added subtrees.
 *
 * Selectors maintenance:
 *   Pinterest changes class names on every deploy — all selectors live in
 *   GIF_SELECTORS / MEDIA_SELECTORS / CLOSEUP_SELECTORS / CAROUSEL_SELECTORS.
 * ============================================================================
 */

import { BaseFeature } from '../core/registry.js';
import { DomObserver } from '../core/observer.js';

// ─── Shared selectors ────────────────────────────────────────────────────────

/**
 * Pin card root — exactly ONE element per pin. The carousel scheduler walks
 * pins with querySelectorAll(), so a duplicate match would advance the same
 * carousel several times per tick.
 *
 * 2026-12 feed update: `data-test-id="pin"` is gone. The card is now
 * `<div data-test-pin-id="…" data-test-id="w3cmzgvh">` wrapping the
 * `[aria-label="Pin card"]` role="group" (the legacy hook is kept so older
 * layouts keep working).
 */
const PIN_ROOT =
  '[data-test-pin-id], [data-test-id="pin"], [data-test-id="gated-pin-rep"]';

/**
 * What Pinterest renders instead of a <video> until the player is mounted:
 *   - new markup — the video poster image served from `i.pinimg.com/videos/…`;
 *   - legacy markup — an element whose data-test-id ends in `-vp`.
 */
const VIDEO_STANDIN =
  'img[src*="/videos/"], img[srcset*="/videos/"], ' +
  'img[data-src*="/videos/"], img[data-srcset*="/videos/"], ' +
  '[data-test-id$="-vp"]';

// ─── GIF selectors ───────────────────────────────────────────────────────────

export const GIF_SELECTORS = {
  pin: PIN_ROOT,
  video: 'video',

  gifImg:
    'img[src*=".gif"], img[data-src*=".gif"], ' +
    'img[srcset*=".gif"], img[data-srcset*=".gif"]',
};

// ─── Video selectors ─────────────────────────────────────────────────────────

export const MEDIA_SELECTORS = {
  pin: PIN_ROOT,
  video: 'video',

  // Marker for a video pin: the duration chip «0:XX» in the legacy markup or a
  // video-slide poster from i.pinimg.com/videos/… in the current markup.
  videoPinMarker:
    `[data-test-id="PinTypeIdentifier"], [data-test-id="gated-pin-video"], ${VIDEO_STANDIN}`,

  // What Pinterest replaces with <video>: the video-slide poster in the current
  // markup or an attribute such as "9eb7584-vp" in the legacy one (the hash
  // changes between deploys, the -vp suffix stays stable).
  videoPlaceholder: VIDEO_STANDIN,

  // Mounted video player.
  videoPlayer: '[data-test-id="web-video-player"], .player_1r video',

  media: `video, ${VIDEO_STANDIN}`,
};

/** Find the visible poster Pinterest renders before mounting its video player. */
export function findVisibleVideoPoster(pin, isVisible) {
  const placeholders = pin.querySelectorAll(MEDIA_SELECTORS.videoPlaceholder);
  const placeholder = Array.from(placeholders).find(isVisible);
  if (placeholder) return placeholder;

  return (
    Array.from(pin.querySelectorAll('.PinCard__imageWrapper img')).find(isVisible) ?? null
  );
}

// ─── Aggressive autoplay bypass constants ────────────────────────────────────

/** Attribute set on videos that must keep playing regardless of Pinterest. */
const FORCE_PLAY_ATTR = 'data-pt-force-play';

/** Selectors of open closeup (pin detail) — never aggressively autoplay there
 *  so the user retains full player control. */
const CLOSEUP_SELECTORS = [
  '[data-test-id="closeup-visual-container"]',
  '[data-test-id="closeup-video-with-visibility"]',
  '[data-test-id="story-pin-video-block"]',
  '[data-test-id="pin-closeup-image"]',
  '[data-video-signature]'
].join(',');

/** Patched once per page — the pause() override lives for the page lifetime. */
let _pausePatched = false;
/** Captured original pause() — the override falls through to it whenever the
 *  force-play attribute is absent, so leaving the patch installed is safe. */
let _originalPause = null;

const MARK = 'ptMediaDone';           // element already processed
const GIF_MARK = 'ptGifOriginal';     // src swapped to the .gif
const HOVER_MARK = 'ptHoverNudged';   // pin already received a synthetic hover
const AGGRESSIVE_MARK = 'ptAggressiveHooked'; // video already hooked by bypass

/** Set to `true` to enable verbose trace logging for debugging. */
const DEBUG = false;

/** Debug-only logger — silent when DEBUG is false. */
function logDebug(...args) {
  if (!DEBUG) return;
  console.debug('[pt-tweaker] [DEBUG]', ...args);
}

// ============================================================================
// Feature configs — registry entries
// ============================================================================

export const gifAutoplay = {
  id: 'gifAutoplay',
  title: 'GIF autoplay',
  type: 'js',
  htmlClass: 'pt-autoplay-gif',
  defaultValue: false,
  description: 'Replaces static GIF-pin thumbnails with the original animated .gif',
};

export const videoAutoplay = {
  id: 'videoAutoplay',
  title: 'Video autoplay',
  type: 'js',
  htmlClass: 'pt-autoplay-video',
  defaultValue: false,
  description: 'Autoplays pin videos and aggressively bypasses Pinterest pause in the feed',
};

// ============================================================================
// GIF Autoplay
// ============================================================================

export class GifAutoplayFeature extends BaseFeature {
  constructor(config = gifAutoplay) {
    super(config);
    /** @type {DomObserver|null} */
    this._observer = null;

    logDebug('GifAutoplayFeature constructed');
  }

  init() {
    this._observer = new DomObserver();
    this._observer.on((mutations) => this._onMutations(mutations));
  }

  onEnable() {
    logDebug('GifAutoplayFeature onEnable — starting');
    this._observer?.observe();
    this._scan(document);
    logDebug('GifAutoplayFeature onEnable — done');
  }

  onDisable() {
    logDebug('GifAutoplayFeature onDisable — tearing down');
    this._observer?.disconnect();
    this._revert();
    logDebug('GifAutoplayFeature onDisable — done');
  }

  // ─── Mutation plumbing ────────────────────────────────────────────────────

  _onMutations(mutations) {
    logDebug('gif _onMutations — mutations:', mutations.length);
    for (const mutation of mutations) {
      if (mutation.type !== 'childList' || !mutation.addedNodes.length) continue;
      for (const node of mutation.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        this._scan(node);
      }
    }
  }

  /** Collect GIF images inside root and process them immediately. */
  _scan(root) {
    const found = [];
    if (root instanceof Element && root.matches?.(GIF_SELECTORS.gifImg)) {
      found.push(root);
    }
    const nested = root.querySelectorAll?.(GIF_SELECTORS.gifImg);
    if (nested?.length) found.push(...nested);

    for (const gif of found) {
      if (gif.dataset[GIF_MARK] === '1') continue;
      logDebug('gif _scan — processing gif:', gif);
      this._gifToOriginal(gif);
    }
  }

  // ─── GIF → animated original ─────────────────────────────────────────────

  _gifToOriginal(img) {
    if (!(img instanceof HTMLImageElement)) return;
    if (img.dataset[GIF_MARK] === '1') return;
    if (img.closest(GIF_SELECTORS.video)) return;
    if (!img.closest(GIF_SELECTORS.pin)) return;

    const gifUrl = this._findGifUrl(img);
    if (!gifUrl) return;

    const current = (img.currentSrc || img.getAttribute('src') || '').trim();
    if (current === gifUrl) {
      img.dataset[GIF_MARK] = '1';
      return;
    }

    logDebug('gif _gifToOriginal — swap:', gifUrl);
    img.dataset[GIF_MARK] = '1';
    if (img.hasAttribute('src')) img.dataset.ptPrevSrc = img.getAttribute('src');
    else delete img.dataset.ptPrevSrc;
    if (img.hasAttribute('srcset')) img.dataset.ptPrevSrcset = img.getAttribute('srcset');
    else delete img.dataset.ptPrevSrcset;

    // Remove srcset first — otherwise the browser may pick the jpg variant.
    img.removeAttribute('srcset');
    img.src = gifUrl;
  }

  /** @returns {string|null} */
  _findGifUrl(img) {
    const srcset = img.getAttribute('srcset') || img.getAttribute('data-srcset') || '';
    if (srcset) {
      for (const entry of srcset.split(',')) {
        const url = entry.trim().split(/\s+/)[0];
        if (url && /\.gif(\?|#|$)/i.test(url)) return url;
      }
    }
    const src = img.getAttribute('src') || img.getAttribute('data-src') || '';
    if (/\.gif(\?|#|$)/i.test(src)) return src;
    return null;
  }

  // ─── Revert ──────────────────────────────────────────────────────────────

  _revert() {
    document.querySelectorAll('img[data-pt-gif-original="1"]').forEach((img) => {
      const prevSrc = img.dataset.ptPrevSrc;
      const prevSrcset = img.dataset.ptPrevSrcset;

      delete img.dataset.ptGifOriginal;
      delete img.dataset.ptPrevSrc;
      delete img.dataset.ptPrevSrcset;

      if (prevSrcset != null) img.setAttribute('srcset', prevSrcset);
      if (prevSrc != null) img.setAttribute('src', prevSrc);
    });
  }
}

// ============================================================================
// Video Autoplay (+ Aggressive bypass)
// ============================================================================

export class VideoAutoplayFeature extends BaseFeature {
  constructor(config = videoAutoplay) {
    super(config);
    /** @type {DomObserver|null} */
    this._observer = null;
    /** @type {IntersectionObserver|null} */
    this._io = null;
    // Aggressive autoplay bypass state
    /** @type {Set<HTMLVideoElement>} videos currently force-playing */
    this._aggressiveVideos = new Set();
    /** @type {number|null} heartbeat interval id */
    this._heartbeatInterval = null;
    /** @type {MutationObserver|null} anti-React attribute observer */
    this._attrObserver = null;
    /** @type {IntersectionObserver|null} visibility observer for force-play */
    this._aggressiveIo = null;
    /** @type {MutationObserver|null} DOM scan observer for new videos */
    this._aggressiveMo = null;
    /** @type {number|null} fallback scan interval id */
    this._fallbackScanInterval = null;

    // Bound handlers (so they can be removed later)
    this._onVisibilityChange = this._onVisibilityChange.bind(this);
    this._onAggressiveCanPlay = this._onAggressiveCanPlay.bind(this);
    this._onAggressivePause = this._onAggressivePause.bind(this);
    this._fallbackScan = this._fallbackScan.bind(this);

    logDebug('VideoAutoplayFeature constructed');
  }

  init() {
    this._observer = new DomObserver();
    this._observer.on((mutations) => this._onMutations(mutations));

    this._io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          if (this._processOne(entry.target)) this._io.unobserve(entry.target);
        }
      },
      { rootMargin: '300px 0px', threshold: 0 }
    );
  }

  onEnable() {
    logDebug('VideoAutoplayFeature onEnable — starting');
    this._observer?.observe();
    this._scan(document);
    this._installAggressiveAutoplay();
    logDebug('VideoAutoplayFeature onEnable — done');
  }

  onDisable() {
    logDebug('VideoAutoplayFeature onDisable — tearing down');
    this._observer?.disconnect();
    this._io?.disconnect();
    this._teardownAggressiveAutoplay();
    this._revert();
    logDebug('VideoAutoplayFeature onDisable — done');
  }

  // ─── Mutation plumbing ────────────────────────────────────────────────────

  _onMutations(mutations) {
    logDebug('video _onMutations — mutations:', mutations.length);
    for (const mutation of mutations) {
      if (mutation.type !== 'childList' || !mutation.addedNodes.length) continue;
      for (const node of mutation.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        this._scan(node);
      }
    }
  }

  /** Collect video / placeholder elements inside root and defer them to IO. */
  _scan(root) {
    const found = [];
    if (root instanceof Element && root.matches?.(MEDIA_SELECTORS.media)) {
      found.push(root);
    }
    const nested = root.querySelectorAll?.(MEDIA_SELECTORS.media);
    if (nested?.length) found.push(...nested);

    for (const el of found) {
      if (el.dataset?.[MARK] === '1') continue;
      this._io?.observe(el);
    }
  }

  // ─── Processing ──────────────────────────────────────────────────────────

  /** First `<video>` that intersects the pin card (ignores off-screen carousel slides). */
  _findVisibleVideoInPin(pin) {
    if (!pin?.querySelectorAll) return null;
    for (const video of pin.querySelectorAll(MEDIA_SELECTORS.video)) {
      if (VideoAutoplayFeature._isVisibleInPin(video, pin)) return video;
    }
    return null;
  }

  _autoplayVisiblePinVideo(pin) {
    const video = this._findVisibleVideoInPin(pin);
    if (!video || video.dataset[MARK] === '1') return;
    video.dataset[MARK] = '1';
    this._autoplayVideo(video);
    this._processAggressiveVideo(video);
  }

  _processOne(el) {
    if (!(el instanceof Element)) return false;

    if (el.matches(MEDIA_SELECTORS.video)) {
      const pin = el.closest(MEDIA_SELECTORS.pin);
      if (pin && !VideoAutoplayFeature._isVisibleInPin(el, pin)) return false;
      if (el.dataset[MARK] === '1') return true;
      el.dataset[MARK] = '1';
      this._autoplayVideo(el);
      this._processAggressiveVideo(el);
      return true;
    }

    if (el.matches(MEDIA_SELECTORS.videoPlaceholder)) {
      const pin = el.closest(MEDIA_SELECTORS.pin);
      if (!pin) return true;

      // Carousel pins keep every slide (and sometimes a mounted <video>) in the
      // DOM — only the slide painted inside the card counts.
      const visibleVideo = this._findVisibleVideoInPin(pin);
      if (visibleVideo) {
        this._autoplayVisiblePinVideo(pin);
        return true;
      }

      if (!VideoAutoplayFeature._isVisibleInPin(el, pin)) return false;

      const posterKey = el.getAttribute('src')
        || el.getAttribute('data-src')
        || el.getAttribute('srcset')
        || '';
      if (pin.dataset.ptNudgePoster === posterKey && pin.dataset[HOVER_MARK]) {
        return true;
      }

      pin.dataset[HOVER_MARK] = '1';
      pin.dataset.ptNudgePoster = posterKey;
      logDebug('_processOne — nudging pin to reveal video', pin);
      this._nudgePinToRevealVideo(pin);
      return true;
    }

    return true;
  }

  /**
   * Pinterest creates the <video> on hover. Dispatch synthetic pointer/mouse
   * events to the center of the pin anchor to trigger the player mount.
   */
  _nudgePinToRevealVideo(pin) {
    // Pinterest often mounts the player before hover but keeps it paused until a
    // real pointer enters the card — synthetic events cannot set :hover (and may
    // check isTrusted). Prefer direct play() when a mounted player exists.
    const mounted = pin.querySelector(MEDIA_SELECTORS.videoPlayer)
      || pin.querySelector(MEDIA_SELECTORS.video);
    if (mounted instanceof HTMLVideoElement) {
      if (VideoAutoplayFeature._isVisibleInPin(mounted, pin)) {
        this._autoplayVideo(mounted);
        this._processAggressiveVideo(mounted);
        this._forcePlayInViewport(mounted);
      }
      return;
    }

    const poster = findVisibleVideoPoster(pin, (el) =>
      VideoAutoplayFeature._isVisibleInPin(el, pin),
    );

    const candidates = [
      poster,
      pin.querySelector('[data-test-id="gated-pin-video"]'),
      pin.querySelector('[data-test-id="pinrep-video"]'),
      pin.querySelector('[aria-label="Pin card"]'),
      pin.querySelector('a[href*="/pin/"]'),
      pin,
    ].filter((el, i, arr) => el instanceof Element && arr.indexOf(el) === i);

    const target = candidates[0] || pin;
    const point = this._centerOf(target);

    // ⚠️ Do NOT call scrollIntoView(): it caused an infinite-scroll loop.
    point.x = Math.max(1, Math.min(window.innerWidth - 1, point.x));
    point.y = Math.max(1, Math.min(window.innerHeight - 1, point.y));

    for (const el of candidates) {
      this._dispatchPointer(el, 'enter', point);
    }

    // Also walk the hit-target stack at the focal point (some builds listen on
    // ancestors returned by elementFromPoint, not the pin anchor).
    let hit = document.elementFromPoint(point.x, point.y);
    const seen = new Set();
    for (let depth = 0; depth < 8 && hit && !seen.has(hit); depth++) {
      seen.add(hit);
      if (pin.contains(hit)) this._dispatchPointer(hit, 'enter', point);
      hit = hit.parentElement;
    }
  }

  _centerOf(el) {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  /**
   * Single dispatcher for synthetic pointer/mouse events.
   * - pointerover/out + mouseover/out — bubble and carry relatedTarget;
   * - pointerenter/leave + mouseenter/leave — do NOT bubble (as in the browser).
   */
  _dispatchPointer(target, phase, point) {
    const isEnter = phase === 'enter';

    // [type, bubbles]
    const events = isEnter
      ? [
        ['pointerover', true],
        ['pointerenter', false],
        ['pointermove', true],
        ['mouseover', true],
        ['mouseenter', false],
        ['mousemove', true],
      ]
      : [
        ['pointerout', true],
        ['pointerleave', false],
        ['mouseout', true],
        ['mouseleave', false],
      ];

    const PointerCtor = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;

    for (const [type, bubbles] of events) {
      const isPointer = type.startsWith('pointer');
      const Ctor = isPointer ? PointerCtor : MouseEvent;

      const init = {
        bubbles,
        cancelable: true,
        composed: true,
        view: window,
        clientX: point.x,
        clientY: point.y,
        // relatedTarget only makes sense for non-enter/move events:
        relatedTarget: isEnter ? null : document.body,
      };

      if (isPointer) {
        init.pointerId = 1;
        init.pointerType = 'mouse';
        init.isPrimary = true;
      }

      try {
        target.dispatchEvent(new Ctor(type, init));
      } catch { /* ignore */ }
    }
  }

  // ─── Video autoplay ──────────────────────────────────────────────────────

  _autoplayVideo(video) {
    if (video.dataset?.ptAutoplayed === '1' && !video.paused) return;
    video.dataset.ptAutoplayed = '1';

    video.muted = true;
    video.defaultMuted = true;
    video.autoplay = true;
    video.loop = true;
    video.playsInline = true;
    video.setAttribute('muted', '');
    video.setAttribute('autoplay', '');
    video.setAttribute('loop', '');
    video.setAttribute('playsinline', '');
    if (!video.hasAttribute('preload') || video.preload === 'none') {
      video.preload = 'auto';
    }

    const kick = () => this._tryPlay(video);
    kick();

    // Pinterest often swaps the blob: src after mounting — this resets
    // playbackState. Restart on every key event (not `once` — src can change).
    for (const type of ['loadeddata', 'canplay', 'loadedmetadata', 'loadstart', 'emptied']) {
      video.addEventListener(type, kick);
    }

  }

  /** Tag in-viewport feed videos so the pause() override can block Pinterest. */
  _forcePlayInViewport(video) {
    if (!(video instanceof HTMLMediaElement)) return;
    if (video.closest(CLOSEUP_SELECTORS)) return;
    if (!VideoAutoplayFeature._isElementInViewport(video)) return;
    video.setAttribute(FORCE_PLAY_ATTR, 'true');
    this._aggressiveVideos.add(video);
    this._enforceAttributes(video);
  }

  _tryPlay(video) {
    try {
      this._forcePlayInViewport(video);
      const r = video.play();
      if (r && typeof r.catch === 'function') {
        r.catch(() => { logDebug('_tryPlay — play() rejected', video); });
      }
    } catch (err) {
      logDebug('_tryPlay — play() threw', err, video);
    }
  }

  /** Walk every feed <video> in/near the viewport and play() (Pinterest pauses until hover). */
  _sweepVisibleFeedVideos() {
    try {
      for (const video of document.querySelectorAll(MEDIA_SELECTORS.video)) {
        if (!(video instanceof HTMLVideoElement)) continue;
        if (video.closest(CLOSEUP_SELECTORS)) continue;
        if (!VideoAutoplayFeature._isElementInViewport(video)) continue;
        if (!video.currentSrc && video.readyState < HTMLMediaElement.HAVE_METADATA) continue;

        this._processAggressiveVideo(video);
        this._forcePlayInViewport(video);
        if (video.paused) {
          this._autoplayVideo(video);
          this._tryPlay(video);
        }
      }
    } catch (err) {
      logDebug('_sweepVisibleFeedVideos — error:', err);
    }
  }

  // ─── Aggressive autoplay bypass ──────────────────────────────────────────

  /** Install the global pause() override and start observing videos. */
  _installAggressiveAutoplay() {
    logDebug('_installAggressiveAutoplay — start');

    // Patch the prototype exactly once per page.
    if (!_pausePatched) {
      _originalPause = HTMLMediaElement.prototype.pause;
      HTMLMediaElement.prototype.pause = function () {
        const isForcePlayed = this.hasAttribute(FORCE_PLAY_ATTR);
        const tabVisible = !document.hidden;
        const inViewport = VideoAutoplayFeature._isElementInViewport(this);
        if (isForcePlayed && tabVisible && inViewport) {
          logDebug('[pause] BLOCKED — force-played & visible', this);
          return; // block Pinterest's pause() on force-played, visible videos
        }
        return _originalPause.call(this);
      };
      _pausePatched = true;
    }

    // Anti-React: keep muted / loop / playsinline pinned on force-played videos.
    this._attrObserver = new MutationObserver((mutations) => {
      for (const mut of mutations) {
        if (mut.type !== 'attributes') continue;
        const video = mut.target;
        if (!(video instanceof HTMLMediaElement)) continue;
        if (video.hasAttribute(FORCE_PLAY_ATTR)) {
          this._enforceAttributes(video);
        }
      }
    });

    // Visibility: force-play when ≥15% in viewport, release when it leaves.
    this._aggressiveIo = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const video = entry.target;
        if (!(video instanceof HTMLMediaElement)) continue;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.1) {
          this._forcePlayInViewport(video);
          if (video.paused && video.currentSrc) this._tryPlay(video);
        } else if (!entry.isIntersecting || entry.intersectionRatio < 0.05) {
          video.removeAttribute(FORCE_PLAY_ATTR);
          this._aggressiveVideos.delete(video);
          if (_originalPause) _originalPause.call(video);
        }
      }
    }, { threshold: [0, 0.1, 0.15, 0.5, 0.8] });

    // Scan newly added DOM for videos.
    this._aggressiveMo = new MutationObserver((mutations) => {
      for (const mut of mutations) {
        for (const node of mut.addedNodes) {
          if (node.nodeType !== 1) continue;
          this._scanAggressive(node);
        }
      }
    });

    this._scanAggressive(document.body);
    this._aggressiveMo.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });

    this._startHeartbeat();

    document.addEventListener('visibilitychange', this._onVisibilityChange);
    // Firefox runs content scripts in an Xray isolated world: patching
    // HTMLMediaElement.prototype.pause above only affects this script's
    // wrapper, not the page's player code. Re-play on the paused event instead
    // (capture phase — media events don't bubble) so a Pinterest pause() is
    // undone immediately rather than waiting for the 600 ms heartbeat.
    document.addEventListener('pause', this._onAggressivePause, true);

    // Fallback scan — catches videos React reuses without addedNodes,
    // and nudges video pins that still lack a <video>.
    this._fallbackScanInterval = setInterval(() => {
      this._fallbackScan();
      this._sweepVisibleFeedVideos();
      this._scanVideoPins();
    }, 2000);

    this._sweepVisibleFeedVideos();

    logDebug('_installAggressiveAutoplay — done');
  }

  /** Tear down the aggressive bypass (called on disable / unload). */
  _teardownAggressiveAutoplay() {
    if (this._heartbeatInterval) {
      clearInterval(this._heartbeatInterval);
      this._heartbeatInterval = null;
    }
    if (this._fallbackScanInterval) {
      clearInterval(this._fallbackScanInterval);
      this._fallbackScanInterval = null;
    }
    this._attrObserver?.disconnect();
    this._aggressiveIo?.disconnect();
    this._aggressiveMo?.disconnect();
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    document.removeEventListener('pause', this._onAggressivePause, true);

    // Release every force-played video so Pinterest can pause it again.
    this._aggressiveVideos.forEach((video) => {
      video.removeAttribute(FORCE_PLAY_ATTR);
    });
    this._aggressiveVideos.clear();

    document.querySelectorAll(`video[${FORCE_PLAY_ATTR}]`).forEach((video) => {
      video.removeAttribute(FORCE_PLAY_ATTR);
    });

    // Restore original pause() prototype — prevents patch chains on re-enable.
    if (_pausePatched && _originalPause) {
      HTMLMediaElement.prototype.pause = _originalPause;
    }
    _pausePatched = false;
    _originalPause = null;
  }

  /** Recursively scan root for <video> elements and hook them. */
  _scanAggressive(root) {
    if (!root) return;
    if (root.tagName === 'VIDEO') {
      this._processAggressiveVideo(root);
    }
    if (root.querySelectorAll) {
      root.querySelectorAll('video').forEach((video) => this._processAggressiveVideo(video));
    }
  }

  /** Hook a single <video> into the aggressive bypass. */
  _processAggressiveVideo(video) {
    if (!(video instanceof HTMLVideoElement)) return;
    if (video.dataset[AGGRESSIVE_MARK] === 'true') return;

    // Never aggressively autoplay inside an open closeup (pin detail view).
    if (video.closest(CLOSEUP_SELECTORS)) return;

    video.dataset[AGGRESSIVE_MARK] = 'true';

    this._attrObserver?.observe(video, {
      attributes: true,
      attributeFilter: ['muted', 'loop', 'playsinline', 'src'],
    });

    video.addEventListener('canplay', this._onAggressiveCanPlay, true);
    this._aggressiveIo?.observe(video);
  }

  /** Instant start on canplay when the video is force-played. */
  _onAggressiveCanPlay(event) {
    const video = event.target;
    if (!(video instanceof HTMLMediaElement)) return;
    if (video.hasAttribute(FORCE_PLAY_ATTR) && video.paused) {
      this._tryPlay(video);
    }
  }

  /** Resume a force-played, visible video when the page pauses it (Firefox path). */
  _onAggressivePause(event) {
    const video = event.target;
    if (!(video instanceof HTMLMediaElement)) return;
    if (!video.hasAttribute(FORCE_PLAY_ATTR)) return;
    if (document.hidden) return;
    if (!VideoAutoplayFeature._isElementInViewport(video)) return;
    this._tryPlay(video);
  }

  /** Force muted / loop / playsinline attributes (anti-React). */
  _enforceAttributes(video) {
    if (!video.muted) video.muted = true;
    if (!video.playsInline) video.playsInline = true;
    if (!video.loop) video.loop = true;
    if (!video.hasAttribute('muted')) video.setAttribute('muted', '');
    if (!video.hasAttribute('playsinline')) video.setAttribute('playsinline', '');
    if (!video.hasAttribute('loop')) video.setAttribute('loop', '');
  }

  /** Heartbeat — keeps force-played, visible videos playing. */
  _startHeartbeat() {
    if (this._heartbeatInterval) return;
    this._heartbeatInterval = setInterval(() => {
      if (document.hidden) return;
      this._sweepVisibleFeedVideos();
      this._aggressiveVideos.forEach((video) => {
        if (video.paused && video.currentSrc) this._tryPlay(video);
      });
    }, 600); // About 1.7 checks per second.
  }

  /** Fallback scan — walks all <video> in DOM and hooks any missed by observers. */
  _fallbackScan() {
    try {
      document.querySelectorAll('video').forEach((video) => {
        if (video.dataset[AGGRESSIVE_MARK] === 'true') return;
        if (video.closest(CLOSEUP_SELECTORS)) return;
        this._processAggressiveVideo(video);
      });
    } catch (err) {
      logDebug('[fallbackScan] error:', err);
    }
  }

  /** Scans video pins that still lack a <video> element.
   *  Video pins are detected by the duration chip (legacy PinTypeIdentifier)
   *  or a video poster; when Pinterest renders an ordinary JPG, the pin image
   *  is used as the fallback poster to trigger lazy player injection.
   */
  _scanVideoPins() {
    try {
      const pins = document.querySelectorAll(MEDIA_SELECTORS.pin);
      let nudgedCount = 0;

      for (const pin of pins) {
        if (this._findVisibleVideoInPin(pin)) {
          this._autoplayVisiblePinVideo(pin);
          continue;
        }

        // Is this a video pin (video poster or legacy duration chip)?
        if (!pin.querySelector(MEDIA_SELECTORS.videoPinMarker)) continue;

        // Prefer the video placeholder, but Pinterest may render an ordinary JPG.
        const poster = findVisibleVideoPoster(pin, (el) =>
          VideoAutoplayFeature._isVisibleInPin(el, pin),
        );
        if (!poster) continue;

        const posterKey = poster.getAttribute('src')
          || poster.getAttribute('data-src')
          || poster.getAttribute('srcset')
          || '';
        if (pin.dataset.ptNudgePoster === posterKey && pin.dataset[HOVER_MARK]) continue;

        // IMPORTANT: simulate hover only for visible elements. Otherwise
        // scrollIntoView() can trigger an infinite scroll, and events dispatched
        // outside the viewport are ignored by Pinterest.
        pin.dataset[HOVER_MARK] = '1';
        pin.dataset.ptNudgePoster = posterKey;
        this._nudgePinToRevealVideo(pin);
        nudgedCount++;
      }

      if (nudgedCount > 0) logDebug('_scanVideoPins — nudged:', nudgedCount);
    } catch (err) {
      logDebug('_scanVideoPins — error:', err);
    }
  }

  /** visibilitychange handler — pause when tab hides, resume when it shows. */
  _onVisibilityChange() {
    if (document.hidden) {
      this._aggressiveVideos.forEach((video) => {
        if (_originalPause) _originalPause.call(video);
      });
    } else {
      this._aggressiveVideos.forEach((video) => {
        if (video.paused && video.currentSrc) this._tryPlay(video);
      });
    }
  }

  /** Viewport check (≥15% from top/bottom edges). */
  static _isElementInViewport(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    return (
      rect.top < window.innerHeight * 0.85 &&
      rect.bottom > window.innerHeight * 0.15 &&
      rect.left < window.innerWidth &&
      rect.right > 0
    );
  }

  /** True when `el` is actually painted inside the pin card — a scrolled-out
   *  carousel slide is translated past the card's edge, so it must not count
   *  as a visible placeholder. */
  static _isVisibleInPin(el, pin) {
    if (!el?.getBoundingClientRect || !pin?.getBoundingClientRect) return false;
    if (!VideoAutoplayFeature._isElementInViewport(el)) return false;
    const r = el.getBoundingClientRect();
    const p = pin.getBoundingClientRect();
    return (
      r.right > p.left &&
      r.left < p.right &&
      r.bottom > p.top &&
      r.top < p.bottom
    );
  }

  // ─── Revert ──────────────────────────────────────────────────────────────

  _revert() {
    document.querySelectorAll('video[data-pt-autoplayed="1"]').forEach((video) => {
      delete video.dataset.ptAutoplayed;
      video.removeAttribute('autoplay');
      try { video.pause?.(); } catch { /* noop */ }
    });

    document.querySelectorAll('video[data-pt-aggressive-hooked="true"]').forEach((video) => {
      delete video.dataset.ptAggressiveHooked;
      video.removeAttribute(FORCE_PLAY_ATTR);
    });

    document.querySelectorAll('[data-pt-hover-nudged]').forEach((el) => {
      delete el.dataset.ptHoverNudged;
      delete el.dataset.ptNudgePoster;
    });
    document.querySelectorAll('[data-pt-media-done="1"]').forEach((el) => {
      delete el.dataset.ptMediaDone;
    });
  }
}

// ============================================================================
// Carousel Autoplay
// ============================================================================

/** Interval between automatic swipes, seconds — number input in the popup. */
const INTERVAL_SETTING = {
  id: 'interval',
  label: 'Interval',
  type: 'number',
  defaultValue: 3,
  min: 0.1,
  max: 1000,
  step: 0.1,
  unit: 's',
};

export const carouselAutoplay = {
  id: 'carouselAutoplay',
  title: 'Carousel autoplay',
  type: 'js',
  htmlClass: 'pt-autoplay-carousel',
  defaultValue: false,
  description: 'Automatically advances carousel pins in the feed',
  settings: [INTERVAL_SETTING],
};

export const CAROUSEL_SELECTORS = {
  pin: PIN_ROOT,
  swiper: '[data-test-id^="carousel-swiper-"]',
  // Dots of the carousel with aria-label="Go to slide N of M".
  dot: '[data-test-id="carousel-ellipsis"] [role="button"]',
};

/** Slides are 100% of the row wide; Pinterest shifts all of them via transform. */
const SLIDE_STEP_PCT = 100;

/** Max deviation of a single advance from the base interval (fraction of it). */
const JITTER_RATIO = 0.5;
/** Heartbeat cap, ms — keeps per-pin randomized due times reasonably accurate. */
const TICK_MS_MAX = 250;

/**
 * Advance a pin's carousel one slide forward (wraps last → first).
 *
 * Current markup: every carousel has a dots row
 * (`[data-test-id="carousel-ellipsis"]`) whose `[role="button"]` items carry
 * `aria-label="Go to slide N of M"` — clicking the NEXT dot lets Pinterest
 * itself advance: it updates the transform, the active dot and mounts the
 * <video> for the newly shown video slide.
 *
 * Fallback (no dots): Pinterest renders slides as
 * `[data-test-id^="carousel-swiper-"]` (min-width 100%) in a flex row and
 * positions them with `transform: translate(-N00%, 0%)` on EVERY slide
 * simultaneously — translate(-k*100%) shows slide k+1, so "next" is -100%;
 * from the last slide wrap to 0% without animating.
 *
 * @param {Element} pin root `[data-test-pin-id]` (legacy: `[data-test-id="pin"]`)
 * @returns {boolean} true if the slide actually moved
 */
export function autoSwipe(pin) {
  if (!(pin instanceof Element)) return false;
  const swipers = pin.querySelectorAll(CAROUSEL_SELECTORS.swiper);
  if (swipers.length < 2) return false; // not a carousel

  // All slides share one transform — read the position from the first.
  const m = (swipers[0].style.transform || '').match(/translate\(\s*(-?\d+(?:\.\d+)?)%/);
  const currentPct = m ? parseFloat(m[1]) : 0;
  const currentIdx = Math.max(0, Math.round(-currentPct / SLIDE_STEP_PCT));

  // Preferred: click the next dot — Pinterest keeps its own state in sync.
  const dots = pin.querySelectorAll(CAROUSEL_SELECTORS.dot);
  if (dots.length >= 2) {
    const nextIdx = (currentIdx + 1) % dots.length;
    dots[nextIdx].click();
    return true;
  }

  // Fallback: edit the shared transform directly.
  if (!m) return false;
  const lastPct = -(swipers.length - 1) * SLIDE_STEP_PCT;
  let nextPct = currentPct - SLIDE_STEP_PCT;
  const wrap = nextPct < lastPct;
  if (wrap) nextPct = 0;
  const transform = `translate(${nextPct}%, 0%)`;

  for (const s of swipers) {
    if (!wrap) {
      s.style.transform = transform;
      continue;
    }
    // last → first must NOT animate (it would sweep through every slide).
    const prev = s.style.transition;
    s.style.transition = 'none';
    s.style.transform = transform;
    void s.offsetWidth; // force reflow so 'none' applies to this frame
    s.style.transition = prev; // '' restores the stylesheet transition
  }
  return true;
}

export class CarouselAutoplayFeature extends BaseFeature {
  constructor(config = carouselAutoplay) {
    super(config);
    /** @type {number|null} */
    this._timer = null;
    /** @type {WeakMap<Element, number>} pin → timestamp (ms) of its next swipe */
    this._nextSwipeAt = new WeakMap();
    this._tick = this._tick.bind(this);
  }

  onEnable() {
    this._tick(); // first pass right away — seeds per-pin schedules
    this._timer = setInterval(this._tick, this._tickMs());
  }

  onDisable() {
    clearInterval(this._timer);
    this._timer = null;
    this._nextSwipeAt = new WeakMap();
  }

  /** Persisted swipe interval, seconds → ms (clamped to the 0.1–1000 range). */
  _intervalMs() {
    const n = Number(this.settingValues.interval);
    const sec = Number.isFinite(n) ? n : INTERVAL_SETTING.defaultValue;
    return Math.min(Math.max(sec, INTERVAL_SETTING.min), INTERVAL_SETTING.max) * 1000;
  }

  /** Heartbeat length — short enough to honor the per-pin jitter. */
  _tickMs() {
    return Math.min(TICK_MS_MAX, this._intervalMs());
  }

  /** Randomized delay until a pin's next swipe: interval ± JITTER_RATIO. */
  _nextDelayMs() {
    const interval = this._intervalMs();
    const jitter = (Math.random() * 2 - 1) * interval * JITTER_RATIO;
    return Math.max(this._tickMs(), interval + jitter);
  }

  /** Popup changed the interval — restart the timer and re-stagger the pins. */
  onSettings() {
    this._nextSwipeAt = new WeakMap();
    if (this._timer == null) return;
    clearInterval(this._timer);
    this._timer = setInterval(this._tick, this._tickMs());
  }

  /** One heartbeat for all pins; each pin swipes on its own randomized schedule. */
  _tick() {
    if (document.hidden) return;
    const now = performance.now();
    for (const pin of document.querySelectorAll(CAROUSEL_SELECTORS.pin)) {
      if (pin.matches(':hover')) continue;
      const r = pin.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) continue;

      const dueAt = this._nextSwipeAt.get(pin);
      if (dueAt == null) {
        // First sighting: spread carousels out over one interval so they
        // don't all advance at the same instant.
        this._nextSwipeAt.set(pin, now + Math.random() * this._intervalMs());
        continue;
      }
      if (now < dueAt) continue;
      this._nextSwipeAt.set(pin, now + this._nextDelayMs());
      autoSwipe(pin); // false for non-carousels — that IS the filter
    }
  }
}