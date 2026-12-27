// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NAV_PENDING_ATTR,
  NAV_PENDING_BOOTSTRAP,
  NAV_PENDING_TIMEOUT_MS,
  NAV_TARGET_ATTR,
} from '../src/lib/navPending';

/**
 * The inline tap-feedback script (src/lib/navPending.ts), run the way the
 * layout runs it: evaluated once, before any app code.
 */

const root = () => document.documentElement;
const pending = () => root().hasAttribute(NAV_PENDING_ATTR);

function link(href: string, attrs: Record<string, string> = {}): HTMLAnchorElement {
  const a = document.createElement('a');
  a.setAttribute('href', href);
  for (const [k, v] of Object.entries(attrs)) a.setAttribute(k, v);
  // A child, so the tap lands inside the link like a real card.
  a.appendChild(document.createElement('span'));
  // Keep happy-dom from trying to navigate.
  a.addEventListener('click', (e) => e.preventDefault());
  document.body.appendChild(a);
  return a;
}

function tap(a: HTMLAnchorElement, init: MouseEventInit = {}): void {
  a.firstElementChild!.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true, ...init }),
  );
}

// Installed once: the script wraps history and adds document listeners.
new Function(NAV_PENDING_BOOTSTRAP)();

describe('tap feedback for page changes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    window.dispatchEvent(new Event('pageshow'));
  });
  afterEach(() => vi.useRealTimers());

  it('marks the page and the tapped link for a link to another page', () => {
    const a = link('/learn/');
    expect(pending()).toBe(false);
    tap(a);
    expect(pending()).toBe(true);
    expect(a.hasAttribute(NAV_TARGET_ATTR)).toBe(true);
  });

  it('counts a change of query on the same path as another page', () => {
    tap(link(`${location.pathname}?topic=fractions`));
    expect(pending()).toBe(true);
  });

  it('leaves alone links that do not change this page', () => {
    for (const a of [
      link(location.pathname + location.search),
      link('#section'),
      link('https://example.com/elsewhere'),
      link('/file.pdf', { download: '' }),
      link('/learn/', { target: '_blank' }),
    ]) {
      tap(a);
      expect(pending(), a.outerHTML).toBe(false);
    }
    // …and a tap meant for a new tab or window.
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }]) {
      tap(link('/learn/'), init);
      expect(pending(), JSON.stringify(init)).toBe(false);
    }
  });

  it('clears when the router commits the page change', () => {
    const a = link('/learn/');
    tap(a);
    history.pushState(null, '', location.href);
    expect(pending()).toBe(false);
    expect(a.hasAttribute(NAV_TARGET_ATTR)).toBe(false);

    tap(a);
    history.replaceState(null, '', location.href);
    expect(pending()).toBe(false);
  });

  it('clears on back/forward and on a page restored from the cache', () => {
    const a = link('/learn/');
    for (const type of ['popstate', 'pageshow']) {
      tap(a);
      expect(pending()).toBe(true);
      window.dispatchEvent(new Event(type));
      expect(pending(), type).toBe(false);
    }
  });

  it('gives up after the timeout, so a cancelled navigation does not leave it running', () => {
    tap(link('/learn/'));
    vi.advanceTimersByTime(NAV_PENDING_TIMEOUT_MS - 1);
    expect(pending()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(pending()).toBe(false);
  });

  it('moves the mark when a second link is tapped', () => {
    const first = link('/learn/');
    const second = link('/progress/');
    tap(first);
    tap(second);
    expect(first.hasAttribute(NAV_TARGET_ATTR)).toBe(false);
    expect(second.hasAttribute(NAV_TARGET_ATTR)).toBe(true);
  });
});
