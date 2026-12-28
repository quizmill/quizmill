'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';

/**
 * One device-level opt-in: icon + title + blurb beside a switch, an
 * optional "Open …" link once it is on, and any extra footer content
 * (the analytics card's device id, the weekly target's controls). Every
 * "This device" card is one of these, so the toggles can't drift apart in
 * markup or accessibility.
 */
export function OptInCard({
  icon: Icon,
  title,
  blurb,
  checked,
  onToggle,
  testId,
  link,
  cardTestId,
  children,
}: {
  icon: LucideIcon;
  title: string;
  blurb: ReactNode;
  checked: boolean;
  onToggle: () => void;
  /** data-testid of the switch (the aria-label is the title). */
  testId: string;
  /** Shown under the blurb while the switch is on. */
  link?: { href: string; label: string; testId?: string };
  cardTestId?: string;
  children?: ReactNode;
}) {
  return (
    <div
      data-testid={cardTestId}
      className="rounded-2xl border border-ink-200 bg-surface p-5 shadow-xs"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-semibold text-ink-900">
            <Icon className="h-5 w-5 text-ink-500" />
            {title}
          </h3>
          <p className="mt-1 text-sm text-ink-600">{blurb}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-label={title}
          data-testid={testId}
          onClick={onToggle}
          className={cn(
            'tap-feedback relative mt-1 inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors',
            checked ? 'bg-brand-500' : 'bg-ink-200',
          )}
        >
          <span
            className={cn(
              'inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform',
              checked ? 'translate-x-6' : 'translate-x-1',
            )}
          />
        </button>
      </div>
      {checked && link ? (
        <Link
          href={link.href}
          data-testid={link.testId}
          className="tap-feedback mt-4 inline-flex items-center gap-2 rounded-xl border border-ink-200 bg-surface px-4 py-2.5 text-sm font-semibold text-ink-800 shadow-xs hover:bg-ink-50 dark:hover:bg-ink-100"
        >
          <Icon className="h-4 w-4" />
          {link.label}
        </Link>
      ) : null}
      {children}
    </div>
  );
}
