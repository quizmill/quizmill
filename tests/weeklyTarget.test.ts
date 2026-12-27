import { describe, expect, it } from 'vitest';
import type { Attempt } from '@/data/types';
import {
  parseWeeklyTarget,
  recentWeeks,
  sessionMinutes,
  weekMessage,
  weekProgress,
} from '@/lib/weeklyTarget';

let seq = 0;
/** `count` answers on a local day, at 17:00. */
function day(y: number, m: number, d: number, count = 10): Attempt[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `a${(seq += 1)}`,
    sessionId: 's',
    questionId: `q${i}`,
    answeredAt: new Date(y, m - 1, d, 17, i).getTime(),
    selectedAnswer: 'A',
    isCorrect: true,
    timeTakenSeconds: 5,
    subject: 'x',
    topic: `q${i}`,
    difficulty: 1,
  }));
}

// Wednesday 6 January 2027; that week runs Mon 4 – Sun 10.
const WED = new Date(2027, 0, 6, 12);

describe('weekProgress', () => {
  it('counts only days that reach the daily goal, Monday first', () => {
    const attempts = [...day(2027, 1, 4), ...day(2027, 1, 5, 9), ...day(2027, 1, 6, 3)];
    const p = weekProgress(attempts, 4, WED);
    expect(p.days).toEqual([true, false, false, false, false, false, false]);
    expect(p.todayIndex).toBe(2);
    expect(p.daysDone).toBe(1);
    expect(p.remaining).toBe(3);
    expect(p.met).toBe(false);
    expect(p.answeredToday).toBe(3);
    expect(p.neededToday).toBe(7);
    expect(p.questions).toBe(22);
  });

  it('ignores last week and next week', () => {
    const attempts = [...day(2027, 1, 3), ...day(2027, 1, 11), ...day(2027, 1, 10)];
    const p = weekProgress(attempts, 2, WED);
    expect(p.days).toEqual([false, false, false, false, false, false, true]);
    expect(p.questions).toBe(10);
  });

  it('is met at the target and stays met beyond it', () => {
    const attempts = [...day(2027, 1, 4), ...day(2027, 1, 5), ...day(2027, 1, 6)];
    expect(weekProgress(attempts, 3, WED).met).toBe(true);
    const over = weekProgress(attempts, 2, WED);
    expect(over.met).toBe(true);
    expect(over.remaining).toBe(0);
    expect(weekMessage(over)).toBe('Target reached, plus 1 extra day!');
  });

  it('knows when the week can no longer reach the target', () => {
    // Saturday with one day done: Saturday and Sunday are left.
    const sat = new Date(2027, 0, 9, 12);
    const one = day(2027, 1, 4);
    expect(weekProgress(one, 3, sat).reachable).toBe(true);
    const p = weekProgress(one, 4, sat);
    expect(p.daysLeft).toBe(2);
    expect(p.reachable).toBe(false);
    expect(weekMessage(p)).toBe(
      '1 of 4 days this week. A fresh week starts on Monday.',
    );
  });

  it('does not count today twice once today is done', () => {
    const sun = new Date(2027, 0, 10, 20);
    const p = weekProgress(day(2027, 1, 10), 2, sun);
    expect(p.daysLeft).toBe(0);
    expect(p.reachable).toBe(false);
  });
});

describe('weekMessage', () => {
  it('walks a day from nothing to counted', () => {
    expect(weekMessage(weekProgress([], 4, WED))).toBe('4 more days to reach your target.');
    expect(weekMessage(weekProgress(day(2027, 1, 6, 4), 4, WED))).toBe(
      '6 more questions and today counts.',
    );
    expect(weekMessage(weekProgress(day(2027, 1, 6, 9), 4, WED))).toBe(
      '1 more question and today counts.',
    );
    expect(weekMessage(weekProgress(day(2027, 1, 6), 4, WED))).toBe(
      'Today counts. 3 more days to go this week.',
    );
    expect(weekMessage(weekProgress(day(2027, 1, 6), 1, WED))).toBe(
      'Target reached this week!',
    );
    expect(weekMessage(weekProgress(day(2027, 1, 4), 2, WED))).toBe(
      'One more day to reach your target.',
    );
  });
});

describe('recentWeeks', () => {
  it('returns finished weeks oldest first, skipping weeks before any practice', () => {
    const attempts = [
      // two weeks ago (21–27 Dec): two days
      ...day(2026, 12, 22),
      ...day(2026, 12, 27),
      // last week (28 Dec – 3 Jan): a day that falls short
      ...day(2026, 12, 30, 4),
      // this week is not a finished week
      ...day(2027, 1, 4),
    ];
    expect(recentWeeks(attempts, 2, WED)).toEqual([
      { daysDone: 2, met: true },
      { daysDone: 0, met: false },
    ]);
  });

  it('is empty for a learner with no history', () => {
    expect(recentWeeks([], 3, WED)).toEqual([]);
    expect(recentWeeks(day(2027, 1, 5), 3, WED)).toEqual([]);
  });
});

describe('parseWeeklyTarget', () => {
  it('clamps days and trims an over-long reward', () => {
    expect(parseWeeklyTarget('{"days":9,"reward":"x"}')).toEqual({ days: 7, reward: 'x', perDay: 10 });
    expect(parseWeeklyTarget('{"days":0}')).toEqual({ days: 1, reward: '', perDay: 10 });
    expect(parseWeeklyTarget(JSON.stringify({ days: 3, reward: 'r'.repeat(200) }))!.reward).toHaveLength(80);
  });

  it('keeps a session size and reads an older target as the daily goal', () => {
    expect(parseWeeklyTarget('{"days":3,"reward":"","perDay":40}')!.perDay).toBe(40);
    expect(parseWeeklyTarget('{"days":3,"reward":""}')!.perDay).toBe(10);
    expect(parseWeeklyTarget('{"days":3,"perDay":"lots"}')!.perDay).toBe(10);
  });

  it('reads junk as no target', () => {
    expect(parseWeeklyTarget('nope')).toBeUndefined();
    expect(parseWeeklyTarget('{"days":"4"}')).toBeUndefined();
    expect(parseWeeklyTarget('null')).toBeUndefined();
  });
});

describe('session size', () => {
  it('counts a day only once it reaches the session size', () => {
    const attempts = [...day(2027, 1, 4, 40), ...day(2027, 1, 5, 39), ...day(2027, 1, 6, 12)];
    const p = weekProgress(attempts, 3, WED, 40);
    expect(p.days.slice(0, 3)).toEqual([true, false, false]);
    expect(p.neededToday).toBe(28);
    expect(weekMessage(p)).toBe('28 more questions and today counts.');
    // The same history at the default size counts all three days.
    expect(weekProgress(attempts, 3, WED).daysDone).toBe(3);
  });

  it('judges past weeks at the same size', () => {
    const attempts = [...day(2026, 12, 29, 20), ...day(2026, 12, 30, 10)];
    expect(recentWeeks(attempts, 1, WED, 4, 20)).toEqual([{ daysDone: 1, met: true }]);
    expect(recentWeeks(attempts, 2, WED, 4, 20)).toEqual([{ daysDone: 1, met: false }]);
  });
});

describe('sessionMinutes', () => {
  const timed = (n: number, seconds: number, feedback?: number) =>
    day(2027, 1, 4, n).map((a) => ({ ...a, timeTakenSeconds: seconds, feedbackSeconds: feedback }));

  it('estimates from time on the question plus time on the feedback', () => {
    expect(sessionMinutes(timed(20, 20, 10), 40)).toBe(20);
    expect(sessionMinutes(timed(20, 6), 10)).toBe(1);
  });

  it('caps a long pause and ignores unmeasured answers', () => {
    expect(sessionMinutes(timed(20, 900), 10)).toBe(30);
    expect(sessionMinutes(timed(40, 1), 10)).toBeNull();
    expect(sessionMinutes(timed(19, 20), 10)).toBeNull();
  });
});
