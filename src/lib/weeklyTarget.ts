/**
 * The weekly target — a parent-set number of practice DAYS per week.
 *
 * A day counts once it reaches the daily goal (one round,
 * STREAK_MIN_QUESTIONS_PER_DAY), the same rule the streak uses, so the
 * two can never disagree about what a practice day is. The target is
 * days, not questions, on purpose: little and often is what the evidence
 * on spaced practice favours, and a question total can be cleared in one
 * long sitting on the last evening.
 *
 * Weeks run Monday to Sunday in local time. Everything shown is derived
 * from attempts; only the setting itself is kept, as a device preference
 * (never synced, like the other "This device" switches). A missed week
 * costs nothing — the next one starts clean.
 */
import type { Attempt } from '@/data/types';
import { devicePref } from './devicePref';
import { STREAK_MIN_QUESTIONS_PER_DAY, practiceDates } from './stats';

export const WEEKLY_TARGET_KEY = 'quizmill.weeklyTarget.v1';
export const WEEKLY_TARGET_EVENT = 'quizmill:weekly-target';

export const WEEKLY_TARGET_MIN_DAYS = 1;
export const WEEKLY_TARGET_MAX_DAYS = 7;
/** The suggestion when a parent first switches the target on. */
export const WEEKLY_TARGET_DEFAULT_DAYS = 4;
export const WEEKLY_REWARD_MAX_LENGTH = 80;

export interface WeeklyTarget {
  /** Practice days to reach in a week, 1–7. */
  days: number;
  /** What reaching it earns, in the family's own words. Empty = none. */
  reward: string;
}

function clampDays(days: number): number {
  return Math.min(
    WEEKLY_TARGET_MAX_DAYS,
    Math.max(WEEKLY_TARGET_MIN_DAYS, Math.round(days)),
  );
}

/** A stored blob → a target, or undefined for junk. */
export function parseWeeklyTarget(raw: string): WeeklyTarget | null | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return undefined;
    const { days, reward } = value as { days?: unknown; reward?: unknown };
    if (typeof days !== 'number' || !Number.isFinite(days)) return undefined;
    return {
      days: clampDays(days),
      reward:
        typeof reward === 'string' ? reward.slice(0, WEEKLY_REWARD_MAX_LENGTH) : '',
    };
  } catch {
    return undefined;
  }
}

/** null = no target set (the default): nothing about it shows anywhere. */
export const weeklyTargetPref = devicePref<WeeklyTarget | null>({
  key: WEEKLY_TARGET_KEY,
  event: WEEKLY_TARGET_EVENT,
  fallback: null,
  parse: parseWeeklyTarget,
  serialise: (target) =>
    target
      ? JSON.stringify({
          days: clampDays(target.days),
          reward: target.reward.trim().slice(0, WEEKLY_REWARD_MAX_LENGTH),
        })
      : null,
});

/** Local calendar day as an integer (see streak.ts — immune to DST). */
function dayNumber(d: Date): number {
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
}

/** Monday = 0 … Sunday = 6. */
function weekdayIndex(d: Date): number {
  return (d.getDay() + 6) % 7;
}

export interface WeekProgress {
  /** The target in days. */
  target: number;
  /** Monday-first: did that day reach the daily goal? */
  days: boolean[];
  /** Index of today in `days` (0 = Monday). */
  todayIndex: number;
  /** Days that reached the daily goal so far this week. */
  daysDone: number;
  /** Days still needed; 0 once met. */
  remaining: number;
  met: boolean;
  /** Days left in the week that could still count, today included
   *  unless today already counted. */
  daysLeft: number;
  /** False once the target can no longer be reached this week. */
  reachable: boolean;
  /** Questions answered today, toward today counting. */
  answeredToday: number;
  /** Questions today still needs to count; 0 once it does. */
  neededToday: number;
  /** Questions answered this week (all of them, any day). */
  questions: number;
}

/** This week's standing against a target of `target` practice days. */
export function weekProgress(
  attempts: readonly Attempt[],
  target: number,
  today: Date = new Date(),
): WeekProgress {
  const todayNo = dayNumber(today);
  const todayIndex = weekdayIndex(today);
  const monday = todayNo - todayIndex;

  const days = new Array<boolean>(7).fill(false);
  for (const date of practiceDates(attempts)) {
    const offset = dayNumber(date) - monday;
    if (offset >= 0 && offset < 7) days[offset] = true;
  }

  let questions = 0;
  let answeredToday = 0;
  for (const a of attempts) {
    const no = dayNumber(new Date(a.answeredAt));
    if (no < monday || no >= monday + 7) continue;
    questions += 1;
    if (no === todayNo) answeredToday += 1;
  }

  const daysDone = days.filter(Boolean).length;
  const remaining = Math.max(0, target - daysDone);
  const daysLeft = 6 - todayIndex + (days[todayIndex] ? 0 : 1);
  return {
    target,
    days,
    todayIndex,
    daysDone,
    remaining,
    met: daysDone >= target,
    daysLeft,
    reachable: remaining <= daysLeft,
    answeredToday,
    neededToday: Math.max(0, STREAK_MIN_QUESTIONS_PER_DAY - answeredToday),
    questions,
  };
}

export interface WeekResult {
  /** Practice days that week. */
  daysDone: number;
  met: boolean;
}

/**
 * The `count` finished weeks before this one, oldest first, measured
 * against today's target. Weeks before the first ever attempt are left
 * out, so a new learner isn't shown a row of misses.
 */
export function recentWeeks(
  attempts: readonly Attempt[],
  target: number,
  today: Date = new Date(),
  count = 4,
): WeekResult[] {
  if (attempts.length === 0) return [];
  const monday = dayNumber(today) - weekdayIndex(today);
  let first = Infinity;
  for (const a of attempts) first = Math.min(first, dayNumber(new Date(a.answeredAt)));

  const perWeek = new Map<number, number>();
  for (const date of practiceDates(attempts)) {
    const weeksAgo = Math.ceil((monday - dayNumber(date)) / 7);
    if (weeksAgo >= 1 && weeksAgo <= count) {
      perWeek.set(weeksAgo, (perWeek.get(weeksAgo) ?? 0) + 1);
    }
  }

  const weeks: WeekResult[] = [];
  for (let weeksAgo = count; weeksAgo >= 1; weeksAgo -= 1) {
    // Skip weeks that ended before practice ever began.
    if (monday - 7 * weeksAgo + 6 < first) continue;
    const daysDone = perWeek.get(weeksAgo) ?? 0;
    weeks.push({ daysDone, met: daysDone >= target });
  }
  return weeks;
}

/** One line for the card: what to do next, in a child's words. */
export function weekMessage(p: WeekProgress): string {
  if (p.met) {
    const extra = p.daysDone - p.target;
    return extra > 0
      ? `Target reached, plus ${extra} extra ${extra === 1 ? 'day' : 'days'}!`
      : 'Target reached this week!';
  }
  const todayCounts = p.days[p.todayIndex];
  const more = `${p.remaining} more ${p.remaining === 1 ? 'day' : 'days'}`;
  if (!p.reachable) {
    return `${p.daysDone} of ${p.target} days this week. A fresh week starts on Monday.`;
  }
  if (todayCounts) return `Today counts. ${more} to go this week.`;
  if (p.answeredToday > 0) {
    return `${p.neededToday} more ${p.neededToday === 1 ? 'question' : 'questions'} and today counts.`;
  }
  return p.remaining === 1
    ? 'One more day to reach your target.'
    : `${more} to reach your target.`;
}
