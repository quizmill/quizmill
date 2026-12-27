'use client';

import { CalendarCheck, Check, Gift } from 'lucide-react';
import type { Attempt } from '@/data/types';
import { cn } from '@/lib/cn';
import { useDevicePref } from '@/lib/useDevicePref';
import { weekMessage, weekProgress, weeklyTargetPref } from '@/lib/weeklyTarget';

const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const DAY_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

/**
 * This week against the parent-set target: a dot per day, the count, one
 * line on what is left and the reward the family chose. Renders nothing
 * until a target is set in Settings. A week that can no longer be reached
 * is stated plainly and without alarm — the card never turns red.
 */
export function WeeklyTargetCard({ attempts }: { attempts: readonly Attempt[] }) {
  const [target] = useDevicePref(weeklyTargetPref);
  if (!target) return null;

  const p = weekProgress(attempts, target.days, new Date(), target.perDay);
  return (
    <section
      data-testid="weekly-target"
      data-met={p.met ? 'true' : 'false'}
      aria-label="This week's target"
      className={cn(
        'rounded-2xl border p-4 shadow-xs',
        p.met ? 'border-brand-500/40 bg-brand-50' : 'border-ink-200 bg-surface',
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-base font-semibold text-ink-900">
          <CalendarCheck className="h-5 w-5 text-brand-600" aria-hidden />
          This week
        </h2>
        <span
          data-testid="weekly-target-count"
          className="text-sm font-semibold tabular-nums text-ink-700"
        >
          {p.daysDone}/{p.target} days
        </span>
      </div>

      <ol className="mt-3 flex justify-between gap-1" aria-label="Days this week">
        {p.days.map((done, i) => (
          <li key={i} className="flex flex-1 flex-col items-center gap-1">
            <span
              data-testid={`weekly-day-${i}`}
              data-done={done ? 'true' : 'false'}
              aria-label={`${DAY_NAMES[i]}: ${done ? 'practised' : i > p.todayIndex ? 'to come' : 'no practice'}`}
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-full border text-xs',
                done
                  ? 'border-brand-500 bg-brand-500 text-white'
                  : 'border-ink-200 bg-ink-50 text-ink-400',
                i === p.todayIndex && !done && 'border-2 border-brand-500',
              )}
            >
              {done ? <Check className="h-4 w-4" aria-hidden /> : null}
            </span>
            <span
              aria-hidden
              className={cn(
                'text-[11px] font-medium',
                i === p.todayIndex ? 'text-ink-900' : 'text-ink-400',
              )}
            >
              {DAY_LETTERS[i]}
            </span>
          </li>
        ))}
      </ol>

      <p data-testid="weekly-target-message" className="mt-3 text-sm text-ink-700">
        {weekMessage(p)}
      </p>

      {target.reward ? (
        <p
          data-testid="weekly-target-reward"
          className="mt-2 flex items-start gap-2 text-sm text-ink-600"
        >
          <Gift className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden />
          <span>
            <span className="font-semibold text-ink-800">
              {p.met ? 'You earned: ' : 'This week: '}
            </span>
            {target.reward}
          </span>
        </p>
      ) : null}
    </section>
  );
}
