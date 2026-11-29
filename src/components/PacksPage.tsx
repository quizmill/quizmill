'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Boxes,
  Check,
  Copy,
  Download,
  FileJson,
  Link as LinkIcon,
  LoaderCircle,
  PackagePlus,
  PackageX,
  Play,
  RotateCw,
  Store,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { LicenceKeyCard } from '@/components/LicenceKeyCard';
import { APP_CONFIG } from '@/config';
import { buildTimeManifest, buildTimeQuestionCount } from '@/pack/source';
import { packQuestions } from '@/pack/data';
import {
  PACK_LIBRARY_EVENT,
  activatePack,
  ejectPack,
  getInsertedPack,
  insertPack,
  listInsertedPacks,
  packProgress,
  type PackLibraryEntry,
} from '@/lib/packLibrary';
import { cachePackAssets } from '@/lib/packAssets';
import { fetchPackFromUrl, parsePackFiles, type ParseOutcome } from '@/lib/packInsert';
import { recordEvent } from '@/lib/storage';
import { maskLicenceKey, storedLicenceKey } from '@/lib/unlock';
import { useClientState, useMounted } from '@/lib/useMounted';
import {
  loadRegistry,
  registryRepoUrl,
  type PackListing,
  type RegistryResult,
} from '@/lib/packRegistry';

/** Cap the validation errors shown for one failed insert — a malformed
 *  600-question bank can produce hundreds. */
const MAX_ERRORS_SHOWN = 6;

const NO_PACKS: PackLibraryEntry[] = [];

/** Which insert control is working — each wears its own "busy" label. */
type InsertBusy = 'files' | 'url' | null;

/**
 * The outcome of the last insert, shown INSIDE the Insert card. The card
 * is the last thing on the page, so on a laptop the file picker is used
 * scrolled to the bottom: a confirmation at the top of the page went
 * unseen, and "nothing happened" earned a second insert. Keeping it in
 * the card (until the next insert, or "Not now") also makes a second
 * Choose files… a conscious choice rather than a retry.
 */
interface InsertedNotice {
  entry: PackLibraryEntry;
  /** Set once the background image prefetch has something to report. */
  imagesNote?: string;
}

function ProgressLine({ packId }: { packId: string }) {
  // Read after mount: SSG renders with no localStorage.
  const mounted = useMounted();
  const progress = useMemo(() => (mounted ? packProgress(packId) : null), [mounted, packId]);
  if (!progress) return null;
  if (progress.attempts === 0) {
    return <p className="mt-2 text-xs text-ink-500">No progress on this device yet.</p>;
  }
  return (
    <p className="mt-2 text-xs text-ink-500">
      <strong>{progress.sessions}</strong> session{progress.sessions === 1 ? '' : 's'} ·{' '}
      <strong>{progress.attempts}</strong> answer{progress.attempts === 1 ? '' : 's'}
      {progress.lastPractisedAt ? (
        <> · last practised {new Date(progress.lastPractisedAt).toLocaleDateString()}</>
      ) : null}
    </p>
  );
}

/**
 * The licence key a pack was unlocked with, handed back for a second
 * device or the installed app (Packs → Have a licence key? there):
 * masked until tapped, then shown and copied. Nothing for a pack held
 * without a key.
 */
function LicenceKeyLine({ packId }: { packId: string }) {
  // Read after mount: SSG renders with no localStorage.
  const mounted = useMounted();
  const key = useMemo(() => (mounted ? storedLicenceKey(packId) : null), [mounted, packId]);
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  if (!key) return null;

  async function copy() {
    if (!key) return;
    setRevealed(true);
    try {
      await navigator.clipboard.writeText(key);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // no clipboard access — the revealed key is still selectable
    }
  }

  return (
    <div data-testid="pack-licence-key" className="mt-2 flex items-center gap-2 text-xs text-ink-500">
      <span className="shrink-0">Licence key</span>
      <code
        className={
          revealed
            ? 'min-w-0 flex-1 select-all break-all rounded-lg bg-ink-50 px-2 py-1 text-ink-800'
            : 'min-w-0 flex-1 whitespace-nowrap rounded-lg bg-ink-50 px-2 py-1 text-ink-500'
        }
      >
        {revealed ? key : maskLicenceKey(key)}
      </code>
      <Button
        size="sm"
        variant="ghost"
        className="shrink-0"
        data-testid="pack-licence-key-copy"
        onClick={() => void copy()}
      >
        {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}

function PackCard({
  id,
  title,
  description,
  questionCount,
  categoryCount,
  builtIn,
  unlocked,
  active,
  onActivate,
  onEject,
}: {
  id: string;
  title: string;
  description?: string;
  questionCount: number;
  categoryCount?: number;
  builtIn?: boolean;
  /** The built-in pack's unlocked edition is in place: its eject removes
   *  that edition, not the pack. */
  unlocked?: boolean;
  active: boolean;
  onActivate?: () => void;
  onEject?: () => void;
}) {
  return (
    <div
      data-testid={`pack-card-${id}`}
      className={
        active
          ? 'rounded-2xl border-2 border-brand-400 bg-surface p-5 shadow-xs'
          : 'rounded-2xl border border-ink-200 bg-surface p-5 shadow-xs'
      }
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-base font-semibold text-ink-900">{title}</h3>
          <p className="mt-0.5 text-xs text-ink-500">
            {questionCount} question{questionCount === 1 ? '' : 's'}
            {categoryCount ? (
              <> · {categoryCount} categor{categoryCount === 1 ? 'y' : 'ies'}</>
            ) : null}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {builtIn ? (
            <span className="rounded-full border border-ink-200 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-500">
              Built in
            </span>
          ) : null}
          {active ? (
            <span
              data-testid="active-pack-badge"
              className="rounded-full bg-brand-600 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-white"
            >
              Active
            </span>
          ) : null}
        </div>
      </div>
      {/* Its own row: a third badge in the header squeezes the title away. */}
      {unlocked ? (
        <p className="mt-2">
          <span
            data-testid="unlocked-pack-badge"
            className="rounded-full border border-brand-300 bg-brand-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-brand-800"
          >
            Unlocked
          </span>
          <span className="ml-2 text-xs text-ink-500">Full edition, by licence key</span>
        </p>
      ) : null}
      {description ? (
        <p className="mt-1.5 line-clamp-2 text-sm text-ink-600">{description}</p>
      ) : null}
      <ProgressLine packId={id} />
      <LicenceKeyLine packId={id} />
      {!active || onEject ? (
        <div className="mt-3 flex items-center gap-2">
          {!active && onActivate ? (
            <Button size="sm" data-testid={`activate-${id}`} onClick={onActivate}>
              <Play className="h-4 w-4" />
              Make active
            </Button>
          ) : null}
          {onEject ? (
            <Button
              size="sm"
              variant="ghost"
              data-testid={`eject-${id}`}
              onClick={onEject}
              className="text-warn-700"
            >
              <PackageX className="h-4 w-4" />
              {unlocked ? 'Remove unlocked edition' : 'Eject'}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The pack shelf — one installed app, many packs. Lists the built-in pack
 * and every inserted one with its own saved progress, switches the active
 * pack (pointer + reload), ejects packs (progress kept), and inserts new
 * ones from files or a URL.
 */
export function PacksPage() {
  const [entries, setEntries] = useClientState(listInsertedPacks, NO_PACKS);
  const mounted = useMounted();
  const [busy, setBusy] = useState<InsertBusy>(null);
  // Shelf notices (switching, ejected) — the insert's own feedback lives in
  // the Insert card, see InsertedNotice.
  const [message, setMessage] = useState<string | null>(null);
  const [inserted, setInserted] = useState<InsertedNotice | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [url, setUrl] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const feedback = useRef<HTMLDivElement>(null);

  // The published-pack registry — loaded once on mount, best source wins
  // (website API → raw GitHub → the copy baked into this build).
  const [registry, setRegistry] = useState<RegistryResult | null>(null);
  // Keyed on the pack id: several listings can share one repo.
  const [busyListing, setBusyListing] = useState<string | null>(null);

  const refresh = useCallback(() => setEntries(listInsertedPacks()), [setEntries]);
  useEffect(() => {
    window.addEventListener(PACK_LIBRARY_EVENT, refresh);
    let cancelled = false;
    void loadRegistry().then((r) => {
      if (!cancelled) setRegistry(r);
    });
    return () => {
      cancelled = true;
      window.removeEventListener(PACK_LIBRARY_EVENT, refresh);
    };
  }, [refresh]);

  const activeId = APP_CONFIG.packId;
  const buildId = buildTimeManifest.id;
  // A pack handed off by an external host (hash / cloud) is neither built in
  // nor on the shelf — still show it, so "Active" is never invisible.
  const externalActive =
    activeId !== buildId && !entries.some((e) => e.id === activeId);
  // One pack id, one card: the fuller edition a licence key fetched for
  // the built-in pack (same id — src/lib/packLibrary.ts) is not a second
  // pack on the shelf. The built-in card shows its counts and offers to
  // remove it.
  const unlockedEdition = entries.find((e) => e.id === buildId && e.unlockUrl) ?? null;
  const shelfEntries = entries.filter((e) => e !== unlockedEdition);
  const builtInTitle = unlockedEdition?.title ?? buildTimeManifest.title;

  // Bring whichever feedback just rendered (result or errors) into view: the
  // card sits at the foot of the page, so a panel appended below the
  // buttons would otherwise open just under the fold.
  const [feedbackSeq, setFeedbackSeq] = useState(0);
  useEffect(() => {
    if (feedbackSeq === 0) return;
    feedback.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [feedbackSeq]);

  // A new insert owns the feedback area: the previous result OR failure
  // goes before the busy label shows, so a stale verdict never sits under
  // "Reading…" as if it belonged to the file being read.
  function clearFeedback() {
    setMessage(null);
    setInserted(null);
    setErrors([]);
  }

  function beginInsert(kind: InsertBusy) {
    setBusy(kind);
    clearFeedback();
  }

  // Bumped with the feedback itself, never ahead of it: a slow (IndexedDB)
  // insert would otherwise scroll while no panel is there to scroll to.
  async function finishInsert(outcome: ParseOutcome, origin: string) {
    if (!outcome.ok) {
      setFeedbackSeq((n) => n + 1);
      setErrors(outcome.errors);
      return;
    }
    const result = await insertPack(outcome.candidate, { origin, buildPackId: buildId });
    setFeedbackSeq((n) => n + 1);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors([]);
    // Funnel event (src/lib/analytics.ts) — recorded under the ACTIVE pack,
    // naming the one that arrived.
    recordEvent('bundle_inserted', { pack: result.entry.id });
    const notice: InsertedNotice = { entry: result.entry };
    setInserted(notice);
    refresh();
    // Prefetch the pack's images for offline practice — in the background,
    // the insert itself is already done.
    const stored = await getInsertedPack(result.entry.id);
    if (stored) {
      void cachePackAssets(stored).then(({ total, cached }) => {
        if (total > 0 && cached > 0) {
          // Only THIS insert's prefetch may annotate the panel: a re-insert
          // of the same pack id shows a new notice, and a slow prefetch from
          // the earlier one must not describe it.
          setInserted((cur) =>
            cur && cur.entry === notice.entry
              ? { ...cur, imagesNote: `${cached} of ${total} images saved for offline use.` }
              : cur,
          );
        }
      });
    }
  }

  async function handleFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    beginInsert('files');
    try {
      const files = await Promise.all(
        Array.from(list).map(async (f) => ({ name: f.name, text: await f.text() })),
      );
      await finishInsert(parsePackFiles(files), files.map((f) => f.name).join(', '));
    } finally {
      setBusy(null);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function handleUrl() {
    // Same guard as the Fetch button: Enter in the field must not start a
    // second insert while one is reading or fetching.
    if (busy !== null || !url.trim()) return;
    beginInsert('url');
    try {
      await finishInsert(await fetchPackFromUrl(url), url.trim());
      setUrl('');
    } finally {
      setBusy(null);
    }
  }

  async function handleRegistryInsert(listing: PackListing) {
    if (busyListing) return;
    setBusyListing(listing.id);
    clearFeedback();
    const repoUrl = registryRepoUrl(listing);
    try {
      await finishInsert(await fetchPackFromUrl(repoUrl), repoUrl);
    } finally {
      setBusyListing(null);
    }
  }

  async function switchTo(id: string | null, title: string) {
    const activated = await activatePack(id, { buildPackId: buildId });
    if (!activated.ok) {
      setMessage(`Couldn't switch to “${title}”: ${activated.error}.`);
      return;
    }
    setMessage(id === activeId ? `Reloading “${title}”…` : `Switching to “${title}”…`);
    // Any #pack= hash would outrank the pointer on reload — drop it first.
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    window.location.reload();
  }

  async function handleEject(entry: PackLibraryEntry) {
    const ok = window.confirm(
      `Eject “${entry.title}”?\n\nThe pack is removed from this device, but your progress for it is kept — insert the pack again and you'll pick up where you left off.${
        entry.id === activeId ? '\n\nIt is the active pack, so the app will switch back to the built-in pack.' : ''
      }`,
    );
    if (!ok) return;
    const { wasActive } = await ejectPack(entry.id, { buildPackId: buildId });
    if (wasActive) {
      window.location.reload();
      return;
    }
    setMessage(`Ejected “${entry.title}”. Progress kept.`);
    refresh();
  }

  async function handleRemoveUnlocked(entry: PackLibraryEntry) {
    const ok = window.confirm(
      `Remove the unlocked edition of “${entry.title}”?\n\nThe app goes back to the ${buildTimeQuestionCount} question${
        buildTimeQuestionCount === 1 ? '' : 's'
      } it came with. Your progress and your licence key are kept — enter the key again and all ${entry.questionCount} questions are back.`,
    );
    if (!ok) return;
    await ejectPack(entry.id, { buildPackId: buildId });
    // On screen with or without the pointer naming it (the boot path
    // prefers it either way), so the pointer can't say whether to reload.
    if (entry.id === activeId) {
      window.location.reload();
      return;
    }
    setMessage(`Removed the unlocked edition of “${entry.title}”. Progress kept.`);
    refresh();
  }

  return (
    <main className="flex flex-col gap-5">
      <header className="flex items-center justify-between">
        <Link
          href="/"
          className="tap-feedback inline-flex items-center gap-1 rounded-full px-2 py-1 text-sm font-medium text-ink-600 hover:bg-ink-100"
        >
          <ArrowLeft className="h-4 w-4" />
          Home
        </Link>
      </header>

      <div>
        <h1 className="flex items-center gap-2 text-3xl font-bold text-ink-900">
          <Boxes className="h-7 w-7 text-brand-600" />
          Packs
        </h1>
        <p className="mt-1 text-ink-500">
          One app, many packs. Insert a pack, practise, swap — each pack&apos;s
          progress stays saved on this device.
        </p>
      </div>

      {message ? (
        <div
          data-testid="packs-message"
          className="rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-800"
        >
          {message}
        </div>
      ) : null}

      <section className="flex flex-col gap-3" data-testid="pack-shelf">
        {externalActive && mounted ? (
          <PackCard
            id={activeId}
            title={APP_CONFIG.title}
            description={APP_CONFIG.description}
            questionCount={packQuestions.length}
            categoryCount={APP_CONFIG.categories.length}
            active
          />
        ) : null}
        <PackCard
          id={buildId}
          title={builtInTitle}
          description={unlockedEdition?.description ?? buildTimeManifest.description}
          questionCount={unlockedEdition?.questionCount ?? buildTimeQuestionCount}
          categoryCount={unlockedEdition?.categoryCount ?? buildTimeManifest.categories.length}
          builtIn
          unlocked={unlockedEdition !== null}
          active={mounted && activeId === buildId}
          onActivate={() => switchTo(null, builtInTitle)}
          onEject={unlockedEdition ? () => handleRemoveUnlocked(unlockedEdition) : undefined}
        />
        {shelfEntries.map((entry) => (
          <PackCard
            key={entry.id}
            id={entry.id}
            title={entry.title}
            description={entry.description}
            questionCount={entry.questionCount}
            categoryCount={entry.categoryCount}
            active={mounted && activeId === entry.id}
            onActivate={() => switchTo(entry.id, entry.title)}
            onEject={() => handleEject(entry)}
          />
        ))}
      </section>

      <LicenceKeyCard />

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
          {registry?.source === 'builtin'
            ? ' Offline: showing the copy bundled with this app.'
            : null}
        </p>
        {!registry ? (
          <p className="mt-4 text-sm text-ink-400">Loading the registry…</p>
        ) : (
          <ul className="mt-2 flex flex-col divide-y divide-ink-100">
            {registry.listings.map((l) => {
              const builtIn = l.id === buildId;
              const onShelf = entries.some((e) => e.id === l.id);
              return (
                <li key={l.id} className="flex items-start gap-3 py-3">
                  <span
                    aria-hidden
                    className="mt-1.5 h-3 w-3 shrink-0 rounded-full border border-ink-200"
                    style={{ backgroundColor: l.themeColor ?? 'transparent' }}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink-900">{l.title}</p>
                    {l.questionCount || l.categories?.length ? (
                      <p className="text-xs text-ink-500">
                        {l.questionCount ? `${l.questionCount} questions` : null}
                        {l.questionCount && l.categories?.length ? ' · ' : null}
                        {l.categories?.length
                          ? `${l.categories.length} categor${l.categories.length === 1 ? 'y' : 'ies'}`
                          : null}
                      </p>
                    ) : null}
                    <p className="mt-0.5 line-clamp-2 text-xs text-ink-600">{l.description}</p>
                  </div>
                  {builtIn || onShelf ? (
                    <span className="mt-1 shrink-0 rounded-full border border-ink-200 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-500">
                      {builtIn ? 'Built in' : 'On the shelf'}
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="mt-0.5 shrink-0"
                      data-testid={`registry-insert-${l.id}`}
                      disabled={busyListing !== null}
                      onClick={() => void handleRegistryInsert(l)}
                    >
                      <Download className="h-4 w-4" />
                      {busyListing === l.id ? 'Inserting…' : 'Insert'}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-ink-200 bg-surface p-5 shadow-xs">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-ink-900">
          <PackagePlus className="h-5 w-5 text-ink-500" />
          Insert a pack
        </h2>
        <p className="mt-1 text-sm text-ink-600">
          From a pack&apos;s files (<code>pack.json</code> +{' '}
          <code>questions.json</code>), a single bundle <code>.json</code>, or a
          URL — a GitHub pack repo works directly.
        </p>

        <div className="mt-4 flex gap-2">
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleUrl();
            }}
            placeholder="https://github.com/you/your-pack"
            aria-label="Pack URL"
            data-testid="insert-url"
            className="min-w-0 flex-1 rounded-xl border border-ink-200 bg-surface px-3 py-2 text-sm text-ink-800 placeholder:text-ink-400 focus:outline-hidden focus:ring-2 focus:ring-brand-500"
          />
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void handleUrl()}
            disabled={busy !== null || !url.trim()}
            data-testid="insert-url-go"
          >
            {busy === 'url' ? (
              <>
                <LoaderCircle className="h-4 w-4 animate-spin" />
                Fetching…
              </>
            ) : (
              <>
                <LinkIcon className="h-4 w-4" />
                Fetch
              </>
            )}
          </Button>
        </div>

        <div className="mt-3">
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            multiple
            className="hidden"
            data-testid="insert-files"
            onChange={(e) => void handleFiles(e.target.files)}
          />
          <Button
            size="sm"
            variant="secondary"
            onClick={() => fileInput.current?.click()}
            disabled={busy !== null}
            data-testid="insert-files-button"
          >
            {busy === 'files' ? (
              <>
                <LoaderCircle className="h-4 w-4 animate-spin" />
                Reading…
              </>
            ) : (
              <>
                <FileJson className="h-4 w-4" />
                Choose files…
              </>
            )}
          </Button>
        </div>

        {inserted ? (
          <div
            ref={feedback}
            data-testid="insert-result"
            role="status"
            className="mt-4 rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-800"
          >
            <p>
              <strong>
                Inserted “{inserted.entry.title}” ({inserted.entry.questionCount} question
                {inserted.entry.questionCount === 1 ? '' : 's'}).
              </strong>{' '}
              {inserted.entry.id === activeId
                ? 'It is the active pack — reload to practise the updated questions.'
                : 'It is on the shelf above. Make it active to start practising.'}
              {inserted.imagesNote ? <> {inserted.imagesNote}</> : null}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {/* Both go through switchTo: the active pack may have arrived
                  from an external handoff (blob or #pack= hash), and either
                  outranks the library pointer at startup — a raw reload would
                  bring the OLD questions back. Pointing the library at the
                  inserted pack and dropping both makes the update stick. */}
              <Button
                size="sm"
                data-testid={
                  inserted.entry.id === activeId ? 'insert-result-reload' : 'insert-result-activate'
                }
                onClick={() => switchTo(inserted.entry.id, inserted.entry.title)}
              >
                {inserted.entry.id === activeId ? (
                  <>
                    <RotateCw className="h-4 w-4" />
                    Reload
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4" />
                    Make active
                  </>
                )}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setInserted(null)}>
                Not now
              </Button>
            </div>
          </div>
        ) : null}

        {errors.length > 0 ? (
          <div
            ref={feedback}
            data-testid="insert-errors"
            className="mt-4 rounded-xl border border-warn-500/40 bg-warn-500/10 px-4 py-3 text-sm text-ink-800"
          >
            <p className="font-semibold">That pack didn&apos;t validate:</p>
            <ul className="mt-1 list-disc pl-5 text-xs">
              {errors.slice(0, MAX_ERRORS_SHOWN).map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
            {errors.length > MAX_ERRORS_SHOWN ? (
              <p className="mt-1 text-xs text-ink-500">
                …and {errors.length - MAX_ERRORS_SHOWN} more.
              </p>
            ) : null}
          </div>
        ) : null}
      </section>
    </main>
  );
}
