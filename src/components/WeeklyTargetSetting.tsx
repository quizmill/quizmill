'use client';

import { CalendarCheck, Minus, Plus } from 'lucide-react';
import type { Attempt } from '@/data/types';
import { cn } from '@/lib/cn';
import { useDevicePref } from '@/lib/useDevicePref';
import {
  WEEKLY_REWARD_MAX_LENGTH,
  WEEKLY_TARGET_DEFAULT_DAYS,
  WEEKLY_TARGET_MAX_DAYS,
  WEEKLY_TARGET_MIN_DAYS,
  recentWeeks,
  weeklyTargetPref,
} from '@/lib/weeklyTarget';
import { STREAK_MIN_QUESTIONS_PER_DAY } from '@/lib/stats';

/**
 * Reward starters. All are things chosen or done together rather than
 * bought, and none depends on a score: the target rewards turning up.
 */
export const REWARD_IDEAS = [
  'You choose Friday’s film',
  'You pick Saturday’s dinner',
  'A board game together',
  '30 minutes later to bed on Saturday',
  'You choose the weekend outing',
] as const;

/**
 * Settings → Weekly target. For the parent: how many practice days a week
 * to aim for and, optionally, what reaching it earns. Off by default; on
 * this device only.
 */
export function WeeklyTargetSetting({ attempts }: { attempts: readonly Attempt[] }) {
  const [target, setTarget] = useDevicePref(weeklyTargetPref);
  const on = target !== null;
  const weeks = on ? recentWeeks(attempts, target.days) : [];
  const reached = weeks.filter((w) => w.met).length;

  return (
    <div
      data-testid="weekly-target-setting"
      className="rounded-2xl border border-ink-200 bg-surface p-5 shadow-xs"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-semibold text-ink-900">
            <CalendarCheck className="h-5 w-5 text-ink-500" />
            Weekly target
          </h3>
          <p className="mt-1 text-sm text-ink-600">
            For parents: a number of practice days to aim for each week, shown on
            Home. A day counts after {STREAK_MIN_QUESTIONS_PER_DAY} questions.
            Short sessions on several days beat one long one, so the target
            counts days, not questions. Agree the number together.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Weekly target"
          data-testid="weekly-target-toggle"
          onClick={() =>
            setTarget(on ? null : { days: WEEKLY_TARGET_DEFAULT_DAYS, reward: '' })
          }
          className={cn(
            'tap-feedback relative mt-1 inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors',
            on ? 'bg-brand-500' : 'bg-ink-200',
          )}
        >
          <span
            className={cn(
              'inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform',
              on ? 'translate-x-6' : 'translate-x-1',
            )}
          />
        </button>
      </div>

      {on ? (
        <div className="mt-4 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium text-ink-800">Days a week</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-label="One day fewer"
                data-testid="weekly-target-fewer"
                disabled={target.days <= WEEKLY_TARGET_MIN_DAYS}
                onClick={() => setTarget({ ...target, days: target.days - 1 })}
                className="tap-feedback inline-flex h-9 w-9 items-center justify-center rounded-full border border-ink-200 text-ink-700 disabled:opacity-40"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span
                data-testid="weekly-target-days"
                className="w-6 text-center text-lg font-semibold tabular-nums text-ink-900"
              >
                {target.days}
              </span>
              <button
                type="button"
                aria-label="One day more"
                data-testid="weekly-target-more"
                disabled={target.days >= WEEKLY_TARGET_MAX_DAYS}
                onClick={() => setTarget({ ...target, days: target.days + 1 })}
                className="tap-feedback inline-flex h-9 w-9 items-center justify-center rounded-full border border-ink-200 text-ink-700 disabled:opacity-40"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-ink-800">
              Reward <span className="font-normal text-ink-500">(optional)</span>
            </span>
            <input
              type="text"
              data-testid="weekly-target-reward-input"
              value={target.reward}
              maxLength={WEEKLY_REWARD_MAX_LENGTH}
              placeholder="What reaching it earns"
              onChange={(e) => setTarget({ ...target, reward: e.target.value })}
              className="rounded-xl border border-ink-200 bg-surface px-3 py-2.5 text-sm text-ink-900 placeholder:text-ink-400"
            />
          </label>

          <div className="flex flex-wrap gap-2" aria-label="Reward ideas">
            {REWARD_IDEAS.map((idea) => (
              <button
                key={idea}
                type="button"
                data-testid="weekly-reward-idea"
                onClick={() => setTarget({ ...target, reward: idea })}
                className="tap-feedback rounded-full border border-ink-200 bg-ink-50 px-3 py-1.5 text-xs font-medium text-ink-700"
              >
                {idea}
              </button>
            ))}
          </div>
          <p className="text-xs text-ink-500">
            Rewards that work best are chosen by the child, done together and
            given the same week. Tie them to turning up, never to scores.
          </p>

          {weeks.length > 0 ? (
            <p data-testid="weekly-target-history" className="text-sm text-ink-600">
              Reached in {reached} of the last {weeks.length}{' '}
              {weeks.length === 1 ? 'week' : 'weeks'} at this target (
              {weeks.map((w) => w.daysDone).join(', ')}{' '}
              {weeks.length === 1 ? 'day' : 'days per week'}).
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
