// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { webcrypto } from 'node:crypto';
import { SettingsPage } from '@/components/SettingsPage';
import { PackPracticeRunner } from '@/pack/PracticeRunner';
import {
  SCRATCHPAD_HIDDEN_KEY,
  loadScratchpadShown,
  saveScratchpadShown,
} from '@/lib/scratchpadPref';
import { clearAll } from '@/lib/storage';

// The scratchpad sits at the bottom of the question screen, and a device
// may switch it off (Settings → Scratchpad).

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (!globalThis.crypto?.randomUUID) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto });
}

let container: HTMLDivElement;
let root: Root | undefined;

beforeEach(() => {
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = undefined;
  container.remove();
});

async function render(el: React.ReactElement) {
  await act(async () => {
    root = createRoot(container);
    root.render(el);
  });
  await act(async () => {});
}

const q = (testid: string) => container.querySelector<HTMLElement>(`[data-testid="${testid}"]`);

describe('Scratchpad device switch', () => {
  it('is shown by default and stored app-level once hidden', () => {
    expect(loadScratchpadShown()).toBe(true);
    saveScratchpadShown(false);
    expect(localStorage.getItem(SCRATCHPAD_HIDDEN_KEY)).toBe('1');
    // A pack reset keeps the device's choice.
    clearAll();
    expect(loadScratchpadShown()).toBe(false);
    saveScratchpadShown(true);
    expect(localStorage.getItem(SCRATCHPAD_HIDDEN_KEY)).toBeNull();
  });

  it('sits after the options and the Check button, not between question and answers', async () => {
    await render(<PackPracticeRunner categoryKey="planets" />);
    const pad = q('scratchpad');
    expect(pad).toBeTruthy();
    const check = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Check answer',
    );
    expect(check).toBeTruthy();
    // DOCUMENT_POSITION_FOLLOWING: the pad comes after the button.
    expect(check!.compareDocumentPosition(pad!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pad!.nextElementSibling).toBeNull();
  });

  it('is gone from the question screen once switched off', async () => {
    saveScratchpadShown(false);
    await render(<PackPracticeRunner categoryKey="planets" />);
    expect(q('scratchpad')).toBeNull();
  });

  it('Settings flips it', async () => {
    await render(<SettingsPage />);
    const toggle = q('scratchpad-setting')!.querySelector<HTMLButtonElement>(
      '[data-testid="scratchpad-setting-toggle"]',
    )!;
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    await act(async () => toggle.click());
    expect(loadScratchpadShown()).toBe(false);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    await act(async () => toggle.click());
    expect(loadScratchpadShown()).toBe(true);
  });
});
