'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, Download, Search, Store } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  groupListings,
  searchListings,
  type PackListing,
  type RegistryGroup,
  type RegistryResult,
} from '@/lib/packRegistry';

/** Below this many packs the whole list is in view: no search field. */
const SEARCH_FROM = 6;

/** Where a listed pack already is on this device, if anywhere. */
export type ListingHeld = 'builtin' | 'shelf' | null;

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * A group title as a readable test id fragment. Lossy ("C++" and "C#"
 * both give "c", a non-Latin title gives ""), so never a DOM id: those
 * come from `useId` and the group's position.
 */
function groupKey(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function ListingRow({
  listing: l,
  held,
  busyListing,
  onInsert,
}: {
  listing: PackListing;
  held: ListingHeld;
  busyListing: string | null;
  onInsert: (listing: PackListing) => void;
}) {
  return (
    <li data-testid={`registry-listing-${l.id}`} className="py-3">
      {/* Title and action share a row; the description gets the full
          width below, so neither is squeezed by the button. */}
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="mt-1.5 h-3 w-3 shrink-0 rounded-full border border-ink-200"
          style={{ backgroundColor: l.themeColor ?? 'transparent' }}
        />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-snug text-ink-900">{l.title}</p>
          {l.questionCount || l.categories?.length ? (
            <p className="mt-0.5 text-xs text-ink-500">
              {l.questionCount ? `${l.questionCount} questions` : null}
              {l.questionCount && l.categories?.length ? ' · ' : null}
              {l.categories?.length ? plural(l.categories.length, 'category', 'categories') : null}
            </p>
          ) : null}
        </div>
        {held ? (
          <span className="mt-0.5 shrink-0 rounded-full border border-ink-200 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-500">
            {held === 'builtin' ? 'Built in' : 'On the shelf'}
          </span>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            className="shrink-0"
            data-testid={`registry-insert-${l.id}`}
            disabled={busyListing !== null}
            onClick={() => onInsert(l)}
          >
            <Download className="h-4 w-4" />
            {busyListing === l.id ? 'Inserting…' : 'Insert'}
          </Button>
        )}
      </div>
      {l.description ? <ListingDescription packId={l.id} text={l.description} /> : null}
    </li>
  );
}

/**
 * A pack's description: three lines, and when that cuts it off, a
 * More/Less toggle so the rest can be read in place. Whether it is cut
 * off is measured, not guessed from its length — the same text fits on a
 * wide screen and overflows on a phone.
 */
function ListingDescription({ packId, text }: { packId: string; text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [cutOff, setCutOff] = useState(false);

  useEffect(() => {
    const el = ref.current;
    // Opened, nothing is clamped to measure: the toggle stays to fold it.
    if (!el || expanded) return;
    const measure = () => setCutOff(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    // A rotation or a resize re-wraps the text.
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, expanded]);

  return (
    <div className="mt-1.5 pl-6">
      <p
        ref={ref}
        id={id}
        data-testid={`registry-description-${packId}`}
        className={
          expanded
            ? 'text-xs leading-relaxed text-ink-600'
            : 'line-clamp-3 text-xs leading-relaxed text-ink-600'
        }
      >
        {text}
      </p>
      {cutOff ? (
        <button
          type="button"
          data-testid={`registry-description-more-${packId}`}
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded((cur) => !cur)}
          className="tap-feedback -ml-1 mt-0.5 rounded-sm px-1 py-1 text-xs font-semibold text-brand-700 hover:underline"
        >
          {expanded ? 'Less' : 'More'}
        </button>
      ) : null}
    </div>
  );
}

/**
 * The published-pack registry, browsable. A handful of packs is a plain
 * list. Packs that come in families (the registry's `group`) fold into
 * one header per family — its name, how many packs, how many already on
 * this device — so the page stays a screen long however many packs a
 * family grows to; the search field looks inside every family at once.
 */
export function RegistryBrowser({
  registry,
  heldAs,
  busyListing,
  onInsert,
}: {
  /** Null while the registry is loading. */
  registry: RegistryResult | null;
  heldAs: (packId: string) => ListingHeld;
  /** The pack id being inserted — every other Insert waits for it. */
  busyListing: string | null;
  onInsert: (listing: PackListing) => void;
}) {
  const [query, setQuery] = useState('');
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const listIdBase = useId();

  const listings = registry?.listings;
  const searching = query.trim() !== '';
  const groups = useMemo(
    () => groupListings(searchListings(listings ?? [], query)),
    [listings, query],
  );
  // Asked of the whole registry, not the matches: the headings don't
  // come and go as the learner types.
  const grouped = useMemo(() => (listings ?? []).some((l) => l.group), [listings]);

  function toggle(title: string) {
    setOpened((cur) => {
      const next = new Set(cur);
      if (!next.delete(title)) next.add(title);
      return next;
    });
  }

  function rows(group: RegistryGroup) {
    return group.listings.map((l) => (
      <ListingRow
        key={l.id}
        listing={l}
        held={heldAs(l.id)}
        busyListing={busyListing}
        onInsert={onInsert}
      />
    ));
  }

  return (
    <section
      data-testid="registry-browser"
      className="rounded-2xl border border-ink-200 bg-surface p-5 shadow-xs"
    >
      <h2 className="flex items-center gap-2 text-lg font-semibold text-ink-900">
        <Store className="h-5 w-5 text-ink-500" />
        Browse published packs
      </h2>
      <p className="mt-1 text-sm text-ink-600">
        The community pack registry — insert one straight onto your shelf.
        {registry?.source === 'builtin' ? ' Offline: showing the copy bundled with this app.' : null}
      </p>
      {!listings ? (
        <p className="mt-4 text-sm text-ink-400">Loading the registry…</p>
      ) : (
        <>
          {listings.length >= SEARCH_FROM ? (
            <div className="relative mt-4">
              <Search
                aria-hidden
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search ${listings.length} packs`}
                aria-label="Search published packs"
                data-testid="registry-search"
                className="w-full rounded-xl border border-ink-200 bg-surface py-2 pl-9 pr-3 text-sm text-ink-800 placeholder:text-ink-400 focus:outline-hidden focus:ring-2 focus:ring-brand-500"
              />
            </div>
          ) : null}

          {groups.length === 0 && searching ? (
            <p data-testid="registry-no-matches" className="mt-4 text-sm text-ink-500">
              No published pack matches “{query.trim()}”.
            </p>
          ) : null}

          <div className={grouped ? 'mt-3 flex flex-col gap-2' : 'mt-2'}>
            {groups.map((group, index) => {
              if (group.title === null) {
                return (
                  <div key="ungrouped">
                    {grouped ? (
                      <h3 className="mt-2 text-[11px] font-semibold uppercase tracking-wider text-ink-500">
                        More packs
                      </h3>
                    ) : null}
                    <ul className="flex flex-col divide-y divide-ink-100">{rows(group)}</ul>
                  </div>
                );
              }
              const title = group.title;
              const key = groupKey(title);
              const listId = `${listIdBase}-group-${index}`;
              // A search shows its matches: no tap to see what it found.
              const open = searching || opened.has(title);
              const held = group.listings.filter((l) => heldAs(l.id)).length;
              const dot = group.listings.find((l) => l.themeColor)?.themeColor;
              return (
                <div key={title} className="rounded-xl border border-ink-200">
                  <h3>
                    <button
                      type="button"
                      data-testid={`registry-group-${key}`}
                      aria-expanded={open}
                      aria-controls={listId}
                      disabled={searching}
                      onClick={() => toggle(title)}
                      className="tap-feedback flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-ink-50 disabled:hover:bg-transparent"
                    >
                      <span
                        aria-hidden
                        className="h-3 w-3 shrink-0 rounded-full border border-ink-200"
                        style={{ backgroundColor: dot ?? 'transparent' }}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-ink-900">{title}</span>
                        <span className="block text-xs text-ink-500">
                          {plural(group.listings.length, 'pack', 'packs')}
                          {held > 0 ? ` · ${held} on your shelf` : null}
                        </span>
                      </span>
                      {searching ? null : (
                        <ChevronDown
                          aria-hidden
                          className={
                            open
                              ? 'h-5 w-5 shrink-0 rotate-180 text-ink-400 transition-transform'
                              : 'h-5 w-5 shrink-0 text-ink-400 transition-transform'
                          }
                        />
                      )}
                    </button>
                  </h3>
                  {open ? (
                    <ul
                      id={listId}
                      className="flex flex-col divide-y divide-ink-100 border-t border-ink-100 px-3"
                    >
                      {rows(group)}
                    </ul>
                  ) : null}
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
