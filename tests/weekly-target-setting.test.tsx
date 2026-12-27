// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { webcrypto } from 'node:crypto';
import { SettingsPage } from '@/components/SettingsPage';
import { WeeklyTargetCard } from '@/pack/WeeklyTargetCard';
import type { Attempt } from '@/data/types';
import { WEEKLY_TARGET_KEY, weeklyTargetPref } from '@/lib/weeklyTarget';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

if (!globalThis.crypto?.randomUUID) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto });
}

let container: HTMLDivElement;
let root: Root | undefined;

beforeEach(() => {
  localStorage.clear();
  weeklyTargetPref.resetForTests();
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

const q = <T extends Element = HTMLElement>(testid: string) =>
  container.querySelector<T>(`[data-testid="${testid}"]`);

async function click(el: Element | null) {
  await act(async () => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

/** Ten answers now — enough for today to count. */
function today(count = 10): Attempt[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `a${i}`,
    sessionId: 's',
    questionId: `q${i}`,
    answeredAt: Date.now(),
    selectedAnswer: 'A',
    isCorrect: true,
    timeTakenSeconds: 5,
    subject: 'x',
    topic: `q${i}`,
    difficulty: 1,
  }));
}

describe('Weekly target setting', () => {
  it('is off by default and stores nothing', async () => {
    await render(<SettingsPage />);
    expect(q('weekly-target-toggle')!.getAttribute('aria-checked')).toBe('false');
    expect(q('weekly-target-days')).toBeNull();
    expect(localStorage.getItem(WEEKLY_TARGET_KEY)).toBeNull();
  });

  it('switches on at four days, steps within 1–7 and takes a reward idea', async () => {
    await render(<SettingsPage />);
    await click(q('weekly-target-toggle'));
    expect(q('weekly-target-days')!.textContent).toBe('4');
    expect(weeklyTargetPref.load()).toEqual({ days: 4, reward: '', perDay: 10 });

    await click(q('weekly-target-more'));
    expect(weeklyTargetPref.load()!.days).toBe(5);
    for (let i = 0; i < 6; i += 1) await click(q('weekly-target-fewer'));
    expect(weeklyTargetPref.load()!.days).toBe(1);
    expect(q<HTMLButtonElement>('weekly-target-fewer')!.disabled).toBe(true);

    // A longer session: the day then needs that many questions.
    expect(q('weekly-session-10')!.getAttribute('aria-checked')).toBe('true');
    await click(q('weekly-session-40'));
    expect(weeklyTargetPref.load()!.perDay).toBe(40);
    expect(q('weekly-session-note')!.textContent).toBe('40 questions in a day.');

    await click(q('weekly-reward-idea'));
    const reward = weeklyTargetPref.load()!.reward;
    expect(reward.length).toBeGreaterThan(0);
    expect(q<HTMLInputElement>('weekly-target-reward-input')!.value).toBe(reward);

    await click(q('weekly-target-toggle'));
    expect(localStorage.getItem(WEEKLY_TARGET_KEY)).toBeNull();
  });
});

describe('Weekly target card', () => {
  it('renders nothing without a target', async () => {
    await render(<WeeklyTargetCard attempts={today()} />);
    expect(q('weekly-target')).toBeNull();
  });

  it('shows the count, the days and the reward', async () => {
    weeklyTargetPref.save({ days: 3, reward: 'You choose Friday’s film', perDay: 10 });
    await render(<WeeklyTargetCard attempts={today()} />);
    expect(q('weekly-target-count')!.textContent).toBe('1/3 days');
    expect(container.querySelectorAll('[data-done="true"]')).toHaveLength(1);
    expect(q('weekly-target')!.getAttribute('data-met')).toBe('false');
    expect(q('weekly-target-reward')!.textContent).toBe(
      'This week: You choose Friday’s film',
    );
  });

  it('says the reward is earned once the target is met', async () => {
    weeklyTargetPref.save({ days: 1, reward: 'A board game together', perDay: 10 });
    await render(<WeeklyTargetCard attempts={today()} />);
    expect(q('weekly-target')!.getAttribute('data-met')).toBe('true');
    expect(q('weekly-target-message')!.textContent).toBe('Target reached this week!');
    expect(q('weekly-target-reward')!.textContent).toBe(
      'You earned: A board game together',
    );
  });

  it('counts a day only at the chosen session size', async () => {
    // One day, so the target is reachable whatever weekday the test runs.
    weeklyTargetPref.save({ days: 1, reward: '', perDay: 20 });
    await render(<WeeklyTargetCard attempts={today(10)} />);
    expect(q('weekly-target-count')!.textContent).toBe('0/1 days');
    expect(q('weekly-target-message')!.textContent).toBe('10 more questions and today counts.');
  });

  it('leaves the reward line out when none is set', async () => {
    weeklyTargetPref.save({ days: 2, reward: '', perDay: 10 });
    await render(<WeeklyTargetCard attempts={[]} />);
    expect(q('weekly-target')).toBeTruthy();
    expect(q('weekly-target-reward')).toBeNull();
  });
});
