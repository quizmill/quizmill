/*
 * Injected by the iOS shell at document start, before any page script.
 * It is the whole contract between the web app and the native side, and
 * it only READS the page — the web app does not know it is here:
 *
 *   - navigator.standalone      the app's own "am I installed?" test
 *   - chrome colour             the page background, so the strip behind
 *                               the status bar is always the page's colour
 *   - taps                      a light haptic for every control pressed
 *   - moments                   a verdict, a sticker, a finished round —
 *                               found by the app's stable DOM hooks
 *                               ([data-verdict], data-testid celebration /
 *                               confetti) and turned into sound, haptics
 *                               and confetti natively
 *
 * Kept as a plain script (no build step) so ios/preview.mjs can inject
 * the very same file into a desktop browser.
 */
(function () {
  'use strict';

  var handler =
    window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.quizmill;
  function post(message) {
    try {
      if (handler) handler.postMessage(message);
    } catch (e) {
      /* the native side is gone (page outliving its view) — nothing to do */
    }
  }

  try {
    Object.defineProperty(navigator, 'standalone', { get: function () { return true; } });
  } catch (e) { /* already defined */ }
  window.__QUIZMILL_NATIVE__ = { platform: 'ios' };

  // --- the shell's stylesheet (boot.css, handed over as a string) --------
  // At document start there may be no <html> element yet; wait for one.
  (function addStyle() {
    var css = window.__QUIZMILL_NATIVE_CSS__;
    if (!css) return;
    var parent = document.head || document.documentElement;
    if (!parent) {
      new MutationObserver(function (_records, observer) {
        if (document.documentElement) { observer.disconnect(); addStyle(); }
      }).observe(document, { childList: true });
      return;
    }
    var style = document.createElement('style');
    style.setAttribute('data-quizmill-native', '');
    style.textContent = css;
    parent.appendChild(style);
    delete window.__QUIZMILL_NATIVE_CSS__;
  })();

  // --- errors, read back by the simulator smoke test -------------------
  window.__QUIZMILL_ERRORS__ = [];
  window.addEventListener('error', function (e) {
    var where = e.filename || (e.target && (e.target.src || e.target.href)) || '';
    window.__QUIZMILL_ERRORS__.push(String(e.message || e.type) + ' @ ' + where);
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    window.__QUIZMILL_ERRORS__.push('unhandledrejection: ' + String((e.reason && e.reason.message) || e.reason));
  });

  // --- chrome colour ---------------------------------------------------
  var lastColour = '';
  function isClear(colour) {
    return !colour || colour === 'transparent' || /,\s*0\)$/.test(colour);
  }
  function reportColour() {
    if (!document.body) return;
    var colour = getComputedStyle(document.body).backgroundColor;
    if (isClear(colour)) colour = getComputedStyle(document.documentElement).backgroundColor;
    if (!isClear(colour) && colour !== lastColour) {
      lastColour = colour;
      post({ type: 'chrome', colour: colour });
    }
  }

  // --- taps ------------------------------------------------------------
  var lastGesture = 0;
  document.addEventListener('pointerdown', function (e) {
    lastGesture = Date.now();
    var el = e.target && e.target.closest ? e.target.closest('button, a, [role="button"], summary, label') : null;
    if (el && !el.disabled && el.getAttribute('aria-disabled') !== 'true') post({ type: 'tap' });
  }, { capture: true, passive: true });
  document.addEventListener('keydown', function () { lastGesture = Date.now(); }, { capture: true, passive: true });

  // --- moments ---------------------------------------------------------
  var seen = new WeakSet();
  function centre(el) {
    var r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 28) };
  }
  function moment(kind, el) {
    if (seen.has(el)) return;
    seen.add(el);
    var at = centre(el);
    post({ type: 'moment', kind: kind, x: at.x, y: at.y });
  }
  function each(root, selector, fn) {
    if (root.matches && root.matches(selector)) fn(root);
    if (root.querySelectorAll) Array.prototype.forEach.call(root.querySelectorAll(selector), fn);
  }
  function scan(root) {
    // A verdict only counts as a moment right after the learner did
    // something: a review page that opens on already-marked answers
    // must stay quiet.
    var fresh = Date.now() - lastGesture < 2500;
    each(root, '[data-verdict]', function (el) {
      if (!fresh) { seen.add(el); return; }
      moment(el.getAttribute('data-verdict') === 'correct' ? 'correct' : 'wrong', el);
    });
    each(root, '[data-testid="celebration"]', function (el) { moment('sticker', el); });
    each(root, '[data-testid="confetti"]', function (el) { moment('finish', el); });
  }

  function start() {
    reportColour();
    scan(document.body);
    new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var added = records[i].addedNodes;
        for (var j = 0; j < added.length; j++) if (added[j].nodeType === 1) scan(added[j]);
      }
      reportColour();
    }).observe(document.body, { childList: true, subtree: true });
    // Theme and look are attributes on <html>; the colour follows them.
    new MutationObserver(reportColour).observe(document.documentElement, { attributes: true });
    if (window.matchMedia) {
      var scheme = window.matchMedia('(prefers-color-scheme: dark)');
      if (scheme.addEventListener) scheme.addEventListener('change', function () { setTimeout(reportColour, 50); });
    }
    window.addEventListener('pageshow', reportColour);
  }
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();
