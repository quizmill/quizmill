'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  KeyRound,
  PenLine,
  Printer,
  Trash2,
} from 'lucide-react';
import { APP_CONFIG } from '@/config';
import { PackChip } from '@/components/PackChip';
import { McqMarkdown } from '@/components/McqMarkdown';
import { QrCode } from '@/components/QrCode';
import { Button, buttonStyles } from '@/components/ui/Button';
import { cn } from '@/lib/cn';
import { useStorageData } from '@/lib/useStorage';
import { useClientState, useMounted } from '@/lib/useMounted';
import { PageSkeleton } from '@/components/PageSkeleton';
import {
  correctKeysOf,
  isMatching,
  isMultiAnswer,
  packLevels,
  packManifest,
  packPapers,
  packPapersLabel,
  packQuestions,
  packScenarios,
  sheetScopeLabel,
  PACK_CATEGORY_ICON,
  PACK_CATEGORY_LABEL,
  PACK_CATEGORY_TONE,
  PACK_CONCEPT_BY_ID,
  PACK_PAPER_BY_KEY,
} from '@/pack/data';
import { groupPapers, paperSubject } from '@/pack/papers';
import {
  attemptHistory,
  bankForCategory,
  bankForPaper,
  filterByLevel,
  loadPackLevelFilter,
} from '@/pack/runner';
import { PackImage } from '@/pack/PackImage';
import { PaperMatchTable } from '@/pack/PaperMatchTable';
import { PaperWriteView } from '@/pack/PaperWriteView';
import { deleteSheetInk, hasSheetInk, pruneSheetInk } from '@/pack/paperInk';
import {
  adoptPaperSheet,
  answerBoxLabel,
  composePaperSheet,
  decodePaperPayload,
  deletePaperSheet,
  encodePaperPayload,
  loadPaperSheets,
  payloadFromSheet,
  resolveSheetQuestions,
  savePaperSheet,
  sheetFromPayload,
  sheetIsMarked,
  DEFAULT_PAPER_COUNT,
  PAPER_ALL_MAX,
  PAPER_COUNT_CHOICES,
  SHEET_DATE_FORMAT,
  type PaperCount,
  type PaperSheet,
} from '@/pack/paper';

/** What the URL hash points at: the list/compose screen, one stored
 *  sheet (`#sheet=<id>`), that sheet opened for writing on screen
 *  (`#write=<id>`), or a sheet carried in the link itself
 *  (`#s=<payload>`, the same self-describing payload the printed QR
 *  encodes — so a sheet printed on one device can be opened, and its
 *  answer key printed, on another). */
type HashTarget =
  | { kind: 'list' }
  | { kind: 'sheet'; id: string }
  | { kind: 'write'; id: string }
  | { kind: 'payload'; sheet: PaperSheet }
  | { kind: 'wrong-pack'; pack: string }
  | { kind: 'bad-payload' };

async function targetFromHash(): Promise<HashTarget> {
  if (typeof window === 'undefined') return { kind: 'list' };
  const h = window.location.hash;
  if (h.startsWith('#sheet=')) {
    return { kind: 'sheet', id: decodeURIComponent(h.slice('#sheet='.length)) };
  }
  if (h.startsWith('#write=')) {
    return { kind: 'write', id: decodeURIComponent(h.slice('#write='.length)) };
  }
  if (h.startsWith('#s=')) {
    // Async: the compressed payload form inflates via DecompressionStream
    // (see decodePaperPayload) — same as the mark page.
    const payload = await decodePaperPayload(h.slice('#s='.length));
    if (!payload) return { kind: 'bad-payload' };
    if (payload.pack !== APP_CONFIG.packId) return { kind: 'wrong-pack', pack: payload.pack };
    return { kind: 'payload', sheet: sheetFromPayload(payload) };
  }
  return { kind: 'list' };
}

const SCENARIOS_BY_ID = new Map(packScenarios.map((s) => [s.id, s]));

/** The pack's papers grouped by series, for the compose card's select. */
const PAPER_GROUPS = groupPapers(packPapers);

/**
 * Paper practice — print a worksheet (or write on it on screen), then
 * mark it back in. Three screens on one static route: the compose/list
 * screen, one sheet (`#sheet=<id>`) with its print layout, and that
 * sheet as a page to write on (`#write=<id>` — PaperWriteView, for a
 * tablet when there is no printer), so the browser's back button steps
 * back through them. The marking flow lives at /paper/mark — the sheet's
 * QR deep-links there so any device with this pack (and the same sync
 * key) can enter the answers.
 */
export function PaperPage() {
  const { attempts, sessions } = useStorageData();
  const mounted = useMounted();
  const [sheetId, setSheetId] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  // Why an `#s=` link couldn't be opened here, shown above the list.
  const [linkProblem, setLinkProblem] = useState<
    { kind: 'wrong-pack'; pack: string } | { kind: 'bad-payload' } | null
  >(null);
  // Bumped after create/delete/adopt so the list re-reads localStorage.
  const [sheetsVersion, setSheetsVersion] = useState(0);

  useEffect(() => {
    // Each hash change resolves asynchronously; a stale resolution (the
    // hash moved on while a payload was inflating) must not win.
    let generation = 0;
    const resolve = async () => {
      const mine = ++generation;
      const target = await targetFromHash();
      if (mine !== generation) return;
      if (target.kind === 'payload') {
        // Keep it on this device, then continue as a plain stored sheet
        // (reloads and the back button behave like a sheet made here).
        const adopted = adoptPaperSheet(target.sheet);
        window.history.replaceState(
          null,
          '',
          `#sheet=${encodeURIComponent(adopted.id)}`,
        );
        setSheetsVersion((v) => v + 1);
        setLinkProblem(null);
        setSheetId(adopted.id);
        setWriting(false);
        return;
      }
      setLinkProblem(
        target.kind === 'wrong-pack' || target.kind === 'bad-payload' ? target : null,
      );
      setSheetId(
        target.kind === 'sheet' || target.kind === 'write' ? target.id : null,
      );
      setWriting(target.kind === 'write');
    };
    const onHash = () => void resolve();
    void resolve();
    window.addEventListener('hashchange', onHash);
    return () => {
      generation++; // cancel any in-flight resolution on unmount
      window.removeEventListener('hashchange', onHash);
    };
  }, []);

  const sheets = useMemo(
    () => (mounted ? loadPaperSheets() : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sheetsVersion invalidates the localStorage read
    [mounted, sheetsVersion],
  );

  if (!mounted) return <PageSkeleton />;

  const sheet = sheetId ? sheets.find((s) => s.id === sheetId) : undefined;
  if (sheetId && sheet && writing) {
    return <WriteSheet sheet={sheet} />;
  }
  if (sheetId && sheet) {
    return (
      <SheetView
        sheet={sheet}
        marked={sheetIsMarked(sheet, sessions)}
        onDelete={() => {
          deletePaperSheet(sheet.id);
          deleteSheetInk(sheet.id);
          setSheetsVersion((v) => v + 1);
          window.location.hash = '';
        }}
      />
    );
  }

  return (
    <main className="flex flex-col gap-6">
      <header>
        <PackChip className="mb-2" />
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-3xl font-bold text-ink-900">Paper practice</h1>
          <Link
            href="/"
            className="tap-feedback inline-flex items-center gap-1 rounded-full px-2 py-1 text-sm font-medium text-ink-600 hover:bg-ink-100"
          >
            <ArrowLeft className="h-4 w-4" />
            Home
          </Link>
        </div>
        <p className="mt-1 text-ink-500">
          Print a worksheet — or write on it on a tablet — then mark the
          answers back in. Progress counts just like on-screen practice.
        </p>
      </header>

      {linkProblem ? (
        <p className="rounded-2xl border border-warn-500/40 bg-warn-50 p-4 text-sm text-ink-700">
          {linkProblem.kind === 'wrong-pack' ? (
            <>
              That sheet belongs to a different pack (<strong>{linkProblem.pack}</strong>),
              but this app has <strong>{APP_CONFIG.packId}</strong> active. Swap
              packs first, then open the link again.
            </>
          ) : (
            <>That sheet link couldn&apos;t be read — try scanning the QR code on the printout again.</>
          )}
        </p>
      ) : null}

      <ComposeCard
        attempts={attempts}
        onCreated={(created) => {
          setSheetsVersion((v) => v + 1);
          window.location.hash = `sheet=${encodeURIComponent(created.id)}`;
        }}
      />

      {sheetId && !sheet ? (
        <p className="rounded-2xl border border-warn-500/40 bg-warn-50 p-4 text-sm text-ink-700">
          That sheet isn&apos;t stored on this device — it may have been
          printed elsewhere or deleted. Scan the QR on the printout to mark
          it anyway.
        </p>
      ) : null}

      {sheets.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold text-ink-700">Your sheets</h2>
          <div className="flex flex-col gap-2.5" data-testid="paper-sheet-list">
            {sheets.map((s) => {
              const marked = sheetIsMarked(s, sessions);
              return (
                // A plain anchor, NOT next/link: the router navigates
                // hash-only hrefs via history.pushState, which never fires
                // the `hashchange` event this page (and Coach) key off —
                // the URL would change but the view wouldn't. Native hash
                // navigation fires it and keeps the back button working.
                <a
                  key={s.id}
                  href={`#sheet=${encodeURIComponent(s.id)}`}
                  data-testid={`sheet-row-${s.code}`}
                  className="tap-feedback flex items-center justify-between gap-3 rounded-2xl border border-ink-200 bg-surface p-4 shadow-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-ink-900">
                        {s.code}
                      </span>
                      {marked ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-success-100 px-2 py-0.5 text-[10px] font-semibold text-success-700">
                          <CheckCircle2 className="h-3 w-3" />
                          Marked
                        </span>
                      ) : (
                        <span className="rounded-full bg-ink-100 px-2 py-0.5 text-[10px] font-semibold text-ink-600">
                          Waiting
                        </span>
                      )}
                      {hasSheetInk(s.id) ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-brand-100 px-2 py-0.5 text-[10px] font-semibold text-brand-800">
                          <PenLine className="h-3 w-3" />
                          Written on screen
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-0.5 truncate text-sm text-ink-500">
                      {sheetScopeLabel(s)} · {s.questionIds.length} questions ·{' '}
                      {SHEET_DATE_FORMAT.format(s.createdAt)}
                    </div>
                  </div>
                  <ArrowRight className="h-5 w-5 shrink-0 text-ink-400" />
                </a>
              );
            })}
          </div>
        </section>
      ) : null}
    </main>
  );
}

/** Category + level + count picker — or one of the pack's named papers,
 *  printed whole — creates and stores a sheet. */
function ComposeCard({
  attempts,
  onCreated,
}: {
  attempts: readonly { questionId: string; subject: string; answeredAt: number; isCorrect: boolean }[];
  onCreated: (sheet: PaperSheet) => void;
}) {
  const [categoryKey, setCategoryKey] = useState(
    APP_CONFIG.categories[0]?.key ?? '',
  );
  // Default to the practice level filter so paper matches what the
  // learner is working on.
  const [level, setLevel] = useClientState(loadPackLevelFilter, null);
  const [chosenCount, setCount] = useState<PaperCount>(DEFAULT_PAPER_COUNT);
  // A named paper to print whole (manifest `papers`, #194), or null for
  // a mixed sheet from the category/level/count controls. Not remembered:
  // a paper is printed once; the next sheet is usually a different one.
  const [paperKey, setPaperKey] = useState<string | null>(null);
  const paper = paperKey ? PACK_PAPER_BY_KEY[paperKey] : undefined;

  const mixedBank = filterByLevel(bankForCategory(packQuestions, categoryKey), level);
  // A paper is the unit — every question, in bank order, however many —
  // so its sheet is always "all". The QR is dense for a long paper, but
  // sequential paper ids compress well (see encodePaperPayload).
  const bank = paper ? bankForPaper(packQuestions, paper.key) : mixedBank;
  // "All" prints a whole level in pack order (a past paper as written) —
  // only for a single level small enough for the QR to stay scannable. A
  // one-level pack has no level row to pick from (#201), but its whole bank
  // IS that one level, so "All" stays reachable without a saved filter.
  const singleLevel = level !== null || packLevels.length === 1;
  const allAvailable = singleLevel && bank.length > 0 && bank.length <= PAPER_ALL_MAX;
  const count: PaperCount = paper
    ? 'all'
    : chosenCount === 'all' && !allAvailable
      ? DEFAULT_PAPER_COUNT
      : chosenCount;
  const sheetSize = count === 'all' ? bank.length : Math.min(count, bank.length);

  const create = () => {
    const composed = paper
      ? composePaperSheet(bank, attemptHistory([...attempts]), {
          categoryKey: paperSubject(paper),
          count: 'all',
          paperId: paper.key,
        })
      : composePaperSheet(bank, attemptHistory([...attempts], categoryKey), {
          categoryKey,
          count,
          ...(level ? { level } : {}),
        });
    if (!composed) return;
    savePaperSheet(composed.sheet);
    // The sheet list is capped — ink of a sheet that just aged out goes too.
    pruneSheetInk();
    onCreated(composed.sheet);
  };

  return (
    <section
      className="flex flex-col gap-4 rounded-2xl border border-ink-200 bg-surface p-5 shadow-xs"
      data-testid="paper-compose"
    >
      <h2 className="flex items-center gap-2 text-lg font-semibold text-ink-900">
        <Printer className="h-5 w-5 text-ink-500" />
        New sheet
      </h2>

      {/* The pack's papers, grouped by series — a select, not a pill row:
          there may be dozens with long names. The default stays the mixed
          sheet so the controls below keep their meaning. */}
      {PAPER_GROUPS.length > 0 ? (
        <div className="flex flex-col gap-2">
          <label htmlFor="paper-pick" className="text-sm font-medium text-ink-600">
            {packPapersLabel}
          </label>
          <select
            id="paper-pick"
            data-testid="paper-pick"
            value={paperKey ?? ''}
            onChange={(e) => setPaperKey(e.target.value || null)}
            className="w-full rounded-xl border border-ink-200 bg-surface px-3 py-2 text-sm font-semibold text-ink-900"
          >
            <option value="">A mixed sheet — pick below</option>
            {PAPER_GROUPS.map((group) => {
              const options = group.papers.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                  {p.categoryKey && APP_CONFIG.categories.length > 1
                    ? ` · ${PACK_CATEGORY_LABEL[p.categoryKey] ?? p.categoryKey}`
                    : ''}
                </option>
              ));
              return group.series ? (
                <optgroup key={group.series} label={group.series}>
                  {options}
                </optgroup>
              ) : (
                options
              );
            })}
          </select>
        </div>
      ) : null}

      {paper ? null : (
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium text-ink-600">Category</span>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Category">
          {APP_CONFIG.categories.map((cat) => {
            const active = categoryKey === cat.key;
            const tone = PACK_CATEGORY_TONE[cat.key];
            return (
              <button
                key={cat.key}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setCategoryKey(cat.key)}
                className={cn(
                  'tap-feedback inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold',
                  active
                    ? cn('shadow-xs', tone.card, 'text-ink-900')
                    : 'border-ink-200 bg-surface text-ink-600 hover:text-ink-900',
                )}
              >
                <span aria-hidden>{PACK_CATEGORY_ICON[cat.key]}</span>
                {cat.shortLabel ?? cat.label}
              </button>
            );
          })}
        </div>
      </div>
      )}

      {/* Same rule as Home: one level is nothing to filter by (#201). */}
      {!paper && packLevels.length > 1 ? (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-ink-600">
            {packManifest.levelsLabel ?? 'Level'}
          </span>
          <div
            className="flex gap-1 rounded-full bg-ink-100 p-1"
            role="radiogroup"
            aria-label={packManifest.levelsLabel ?? 'Level'}
          >
            {[{ key: null as string | null, label: 'All' }, ...packLevels].map((lv) => (
              <button
                key={lv.key ?? '__all'}
                type="button"
                role="radio"
                aria-checked={level === lv.key}
                onClick={() => setLevel(lv.key)}
                className={cn(
                  'tap-feedback flex-1 rounded-full px-2.5 py-1.5 text-sm font-semibold transition-colors',
                  level === lv.key
                    ? 'bg-surface text-ink-900 shadow-xs'
                    : 'text-ink-600 hover:text-ink-900',
                )}
              >
                {lv.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {paper ? null : (
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium text-ink-600">Questions</span>
        <div className="flex gap-2" role="radiogroup" aria-label="Question count">
          {[...PAPER_COUNT_CHOICES, ...(allAvailable ? (['all'] as const) : [])].map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={count === c}
              onClick={() => setCount(c)}
              className={cn(
                'tap-feedback flex-1 rounded-xl border px-3 py-2 text-sm font-semibold',
                count === c
                  ? 'border-brand-500/40 bg-brand-50 text-brand-800 shadow-xs'
                  : 'border-ink-200 bg-surface text-ink-600 hover:text-ink-900',
              )}
            >
              {c === 'all' ? 'All' : c}
            </button>
          ))}
        </div>
      </div>
      )}

      <Button
        onClick={create}
        disabled={bank.length === 0}
        data-testid="create-sheet"
      >
        <Printer className="h-4 w-4" />
        Create sheet
        <span className="text-sm font-normal opacity-80">
          · {count === 'all' ? `all ${bank.length}, in order` : `${sheetSize} of ${bank.length} available`}
        </span>
      </Button>
    </section>
  );
}

/**
 * The QR's deep link: the marking page with the whole sheet in the
 * fragment, so marking works on any device with this pack active. Null
 * until the (async, compressed) payload is encoded.
 */
function useMarkUrl(sheet: PaperSheet): string | null {
  const [markUrl, setMarkUrl] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    void encodePaperPayload(payloadFromSheet(sheet, APP_CONFIG.packId)).then(
      (payload) => {
        if (stale) return;
        const base = new URL('mark/', window.location.href.split('#')[0]);
        setMarkUrl(`${base.href}#s=${payload}`);
      },
    );
    return () => {
      stale = true;
    };
  }, [sheet]);
  return markUrl;
}

/** One sheet as a page to write on (`#write=<id>`) — see PaperWriteView. */
function WriteSheet({ sheet }: { sheet: PaperSheet }) {
  const markUrl = useMarkUrl(sheet);
  return (
    <PaperWriteView
      // A different sheet is a fresh page: its ink, undo history and layout
      // width all start over.
      key={sheet.id}
      sheet={sheet}
      markUrl={markUrl}
      onClose={() => {
        window.location.hash = `sheet=${encodeURIComponent(sheet.id)}`;
      }}
    >
      <PrintableSheet sheet={sheet} markUrl={null} variant="screen" />
    </PaperWriteView>
  );
}

/** One sheet: actions + the print layout (also the on-screen preview). */
function SheetView({
  sheet,
  marked,
  onDelete,
}: {
  sheet: PaperSheet;
  marked: boolean;
  onDelete: () => void;
}) {
  const marks = useMemo(
    () => resolveSheetQuestions(sheet.questionIds, packQuestions),
    [sheet],
  );
  const missing = marks.filter((m) => m.question === null).length;

  // Which printable is on screen: the learner's worksheet, or the
  // coach's answer key (correct letters + explanations, same numbering,
  // no QR) — printed separately so the worksheet itself stays
  // answer-free.
  const [view, setView] = useState<SheetPrintView>('sheet');

  // The print stylesheet only strips the app chrome while a sheet is on
  // screen (body[data-paper-print] — see globals.css), so printing any
  // other page keeps working normally. The tab title becomes the sheet's
  // stamp while it's open: browsers derive the "Save as PDF" filename
  // from document.title, so each sheet saves under a unique name
  // (app - code - date, "- answer key" for the coach's copy) instead of
  // piles of identically named PDFs.
  useEffect(() => {
    const original = document.title;
    const date = new Date(sheet.createdAt).toISOString().slice(0, 10);
    const suffix = view === 'key' ? ' - answer key' : '';
    document.title = `${APP_CONFIG.title} - ${sheet.code} - ${date}${suffix}`;
    document.body.setAttribute('data-paper-print', '1');
    return () => {
      document.title = original;
      document.body.removeAttribute('data-paper-print');
    };
  }, [sheet, view]);

  const markUrl = useMarkUrl(sheet);
  // Ink already on this sheet → the button resumes rather than starts.
  const hasInk = useMemo(() => hasSheetInk(sheet.id), [sheet.id]);

  return (
    <main className="flex flex-col gap-5">
      <header className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            window.location.hash = '';
          }}
          className="tap-feedback inline-flex items-center gap-1 rounded-full px-2 py-1 text-sm font-medium text-ink-600 hover:bg-ink-100"
        >
          <ArrowLeft className="h-4 w-4" />
          Sheets
        </button>
        <button
          type="button"
          aria-label="Delete sheet"
          onClick={() => {
            if (window.confirm('Delete this sheet? The printout stops being markable from this device (the QR still works).')) {
              onDelete();
            }
          }}
          className="tap-feedback inline-flex h-9 w-9 items-center justify-center rounded-full text-ink-400 hover:bg-ink-100 hover:text-warn-600"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </header>

      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <h1 className="font-mono text-2xl font-bold text-ink-900">{sheet.code}</h1>
          {marked ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-success-100 px-2 py-0.5 text-xs font-semibold text-success-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Marked
            </span>
          ) : null}
        </div>
        <p className="text-sm text-ink-500">
          {sheetScopeLabel(sheet)} · {sheet.questionIds.length} questions ·{' '}
          {SHEET_DATE_FORMAT.format(sheet.createdAt)}
        </p>
        {missing > 0 ? (
          <p className="text-sm text-warn-600">
            {missing} question{missing === 1 ? '' : 's'} from this sheet{' '}
            {missing === 1 ? 'is' : 'are'} no longer in the pack and will print
            blank.
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex gap-2">
          <Button onClick={() => window.print()} data-testid="print-sheet" block>
            <Printer className="h-4 w-4" />
            Print / PDF
          </Button>
          <Button
            block
            data-testid="write-sheet"
            onClick={() => {
              window.location.hash = `write=${encodeURIComponent(sheet.id)}`;
            }}
          >
            <PenLine className="h-4 w-4" />
            {hasInk ? 'Continue on screen' : 'Write on screen'}
          </Button>
        </div>
        <Link
          href={`/paper/mark/#sheet=${encodeURIComponent(sheet.id)}`}
          className={buttonStyles({ variant: 'secondary', block: true })}
          data-testid="mark-sheet"
        >
          <ClipboardCheck className="h-4 w-4" />
          Mark answers
        </Link>
        <p className="text-center text-xs text-ink-500">
          No printer? <strong>Write on screen</strong> turns the sheet into a
          page to scribble on with a pencil or a finger — best on a tablet.
          Or choose “Save as PDF” in the print dialog to print it elsewhere.
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <div
          role="radiogroup"
          aria-label="What to print"
          className="grid grid-cols-2 gap-1 rounded-xl bg-ink-100 p-1"
        >
          {(
            [
              ['sheet', 'Worksheet', Printer],
              ['key', 'Answer key', KeyRound],
            ] as [SheetPrintView, string, typeof Printer][]
          ).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={view === value}
              data-testid={`view-${value}`}
              onClick={() => setView(value)}
              className={cn(
                'tap-feedback inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold',
                view === value
                  ? 'bg-surface text-ink-900 shadow-xs'
                  : 'text-ink-500 hover:text-ink-700',
              )}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </div>
        {view === 'key' ? (
          <p className="text-center text-xs text-ink-500">
            For the coach: the correct letters and explanations, numbered
            like the worksheet. Print it separately and keep it out of sight.
          </p>
        ) : null}
      </div>

      {view === 'key' ? (
        <PrintableAnswerKey sheet={sheet} />
      ) : (
        <PrintableSheet sheet={sheet} markUrl={markUrl} />
      )}
    </main>
  );
}

/** Which printable the sheet screen shows (and `window.print()` prints). */
type SheetPrintView = 'sheet' | 'key';

/**
 * The worksheet itself — on screen a "paper" preview (explicit white,
 * whatever the app theme), in print the ONLY visible element. Plain
 * borders and black text: worksheet aesthetics, and printers strip
 * background colour anyway.
 *
 * `variant="screen"` is the same sheet as a page to WRITE on
 * (PaperWriteView lays ink over it): no name/date lines or header QR,
 * and roomier — bigger type, a bigger answer box (a finger writes
 * larger than a biro) and blank working space under every question.
 */
function PrintableSheet({
  sheet,
  markUrl,
  variant = 'print',
}: {
  sheet: PaperSheet;
  markUrl: string | null;
  variant?: 'print' | 'screen';
}) {
  const marks = resolveSheetQuestions(sheet.questionIds, packQuestions);
  const screen = variant === 'screen';
  return (
    <div
      className="paper-sheet rounded-2xl border border-ink-200 bg-white p-6 text-neutral-900 shadow-xs"
      data-testid="paper-sheet"
    >
      <div className="flex items-start justify-between gap-4 border-b-2 border-neutral-900 pb-4">
        <div className="min-w-0">
          <div className="text-lg font-bold">{APP_CONFIG.title}</div>
          <div className="mt-0.5 text-sm text-neutral-600">
            {sheetScopeLabel(sheet)} · {sheet.questionIds.length} questions
          </div>
          {screen ? (
            <div className="mt-2 text-sm text-neutral-600">
              Write the letter of your answer in each box. Use any blank
              space for working.
            </div>
          ) : (
            <div className="mt-6 flex gap-6 text-sm text-neutral-600">
              <span className="flex-1 border-b border-neutral-400 pb-0.5">Name</span>
              <span className="flex-1 border-b border-neutral-400 pb-0.5">Date</span>
            </div>
          )}
        </div>
        <div className="flex flex-col items-center">
          {markUrl ? (
            <QrCode
              value={markUrl}
              className="paper-qr h-28 w-28"
              // A long sheet of ids that barely compress can overrun what
              // a QR holds. The sheet still prints and marks — from the
              // device that made it (the sheet list → Mark answers).
              fallback={
                <p
                  className="w-28 text-center text-[10px] leading-snug text-neutral-500"
                  data-testid="qr-too-long"
                >
                  Too long for a QR code — open this sheet in Paper practice
                  and tap Mark answers.
                </p>
              }
            />
          ) : null}
          <span className="mt-1 whitespace-nowrap font-mono text-sm font-bold">
            {sheet.code}
          </span>
        </div>
      </div>

      <ol className="mt-4 flex flex-col divide-y divide-neutral-200">
        {marks.map((mark, i) => {
          const q = mark.question;
          // Print a shared scenario stem once per run of questions, not
          // above every one of them — lookback instead of mutation.
          const prevScenarioId = i > 0 ? marks[i - 1].question?.scenarioId : undefined;
          const scenario =
            q?.scenarioId && q.scenarioId !== prevScenarioId
              ? SCENARIOS_BY_ID.get(q.scenarioId)
              : undefined;
          return (
            <li
              key={mark.questionId}
              className={cn('paper-question flex gap-3', screen ? 'pb-20 pt-5' : 'py-4')}
              data-testid={`sheet-question-${i + 1}`}
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-neutral-900 text-sm font-bold">
                {i + 1}
              </span>
              {q ? (
                <div
                  className={cn(
                    'min-w-0 flex-1 leading-relaxed',
                    screen ? 'text-base' : 'text-sm',
                  )}
                >
                  {scenario?.stem ? (
                    <p className="mb-1.5 rounded-lg bg-neutral-100 p-2 italic text-neutral-700">
                      <McqMarkdown text={scenario.stem} />
                    </p>
                  ) : null}
                  <div className="font-medium">
                    <McqMarkdown text={q.prompt} />
                  </div>
                  {q.image ? (
                    <PackImage src={q.image} className="mt-2 max-h-44 rounded-lg" />
                  ) : null}
                  {isMatching(q) ? <PaperMatchTable question={q} /> : null}
                  <ul className="mt-2 flex flex-col gap-1">
                    {(q.options ?? []).map((opt) => (
                      <li key={opt.key} className="flex items-start gap-2">
                        <span className="font-bold">{opt.key}.</span>
                        <span className="min-w-0">
                          <McqMarkdown text={opt.text} />
                          {opt.image ? (
                            <PackImage
                              src={opt.image}
                              className="mt-1 max-h-24 rounded-sm"
                            />
                          ) : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="flex-1 text-sm italic text-neutral-400">
                  (This question is no longer in the pack.)
                </div>
              )}
              {q && !isMatching(q) ? (
                <div
                  className={cn(
                    'flex shrink-0 flex-col items-center gap-1',
                    screen ? 'w-24' : 'w-16',
                  )}
                >
                  <span
                    className={cn(
                      'rounded-lg border-2 border-neutral-900',
                      screen ? 'h-20 w-24' : 'h-12 w-14',
                    )}
                    data-testid={`answer-box-${i + 1}`}
                  />
                  <span className="text-center text-[9px] leading-tight text-neutral-500">
                    {answerBoxLabel(q)}
                  </span>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>

      <div className="mt-2 border-t-2 border-neutral-900 pt-3 text-center text-[10px] text-neutral-500">
        Sheet {sheet.code} · scan the code to enter the answers · made with
        quizmill
      </div>
    </div>
  );
}

/**
 * The coach's copy of a sheet: the same numbering, the correct letter(s)
 * where the learner's answer box sits, the winning option's text, the
 * explanation and any linked concept card — everything the person going
 * through the marked sheet with the learner wants to hand. Same
 * `.paper-sheet` print treatment as the worksheet; no QR (this page is
 * not for marking) and no name/date lines.
 */
function PrintableAnswerKey({ sheet }: { sheet: PaperSheet }) {
  const marks = resolveSheetQuestions(sheet.questionIds, packQuestions);
  return (
    <div
      className="paper-sheet rounded-2xl border border-ink-200 bg-white p-6 text-neutral-900 shadow-xs"
      data-testid="paper-answer-key"
    >
      <div className="flex items-start justify-between gap-4 border-b-2 border-neutral-900 pb-4">
        <div className="min-w-0">
          <div className="text-lg font-bold">{APP_CONFIG.title}</div>
          <div className="mt-0.5 text-sm font-semibold uppercase tracking-wide text-neutral-700">
            Answer key · for the coach
          </div>
          <div className="mt-0.5 text-sm text-neutral-600">
            {sheetScopeLabel(sheet)} · {sheet.questionIds.length} questions ·{' '}
            {SHEET_DATE_FORMAT.format(sheet.createdAt)}
          </div>
        </div>
        <div className="flex flex-col items-end">
          <span className="font-mono text-xl font-bold">{sheet.code}</span>
          <span className="text-[10px] text-neutral-500">sheet code</span>
        </div>
      </div>

      <ol className="mt-4 flex flex-col divide-y divide-neutral-200">
        {marks.map((mark, i) => {
          const q = mark.question;
          const keys = q ? correctKeysOf(q) : [];
          // The winning option(s) spelled out — except options whose text
          // is just their own letter (image-only options, non-verbal
          // banks), which add nothing next to the key.
          const answerLines = keys.flatMap((k) => {
            const text = q?.options?.find((o) => o.key === k)?.text.trim();
            return text && text !== k ? [{ key: k, text }] : [];
          });
          const concept = q?.conceptId ? PACK_CONCEPT_BY_ID[q.conceptId] : undefined;
          return (
            <li key={mark.questionId} className="paper-question flex gap-3 py-4">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-neutral-900 text-sm font-bold">
                {i + 1}
              </span>
              {q ? (
                <div className="min-w-0 flex-1 text-sm leading-relaxed">
                  <div className="font-medium text-neutral-700">
                    <McqMarkdown text={q.prompt} />
                  </div>
                  {isMatching(q) ? <PaperMatchTable question={q} showAnswers /> : null}
                  {answerLines.length > 0 ? (
                    <div className="mt-1.5 flex flex-col gap-0.5">
                      {answerLines.map((line) => (
                        <div key={line.key} className="flex items-start gap-2">
                          <span className="font-bold">{line.key}.</span>
                          <span className="min-w-0 font-semibold">
                            <McqMarkdown text={line.text} />
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <p
                    className="mt-1.5 text-neutral-800"
                    data-testid="key-explanation"
                  >
                    <McqMarkdown text={q.explanation} />
                  </p>
                  {concept ? (
                    <div className="mt-2 rounded-lg border border-neutral-300 p-2 text-[13px] text-neutral-700">
                      <div className="font-semibold">Concept: {concept.title}</div>
                      <div className="mt-0.5">
                        <McqMarkdown text={concept.body} />
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="flex-1 text-sm italic text-neutral-400">
                  (This question is no longer in the pack.)
                </div>
              )}
              {q && !isMatching(q) ? (
                <div className="flex w-16 shrink-0 flex-col items-center gap-1">
                  <span
                    className="flex h-12 w-14 items-center justify-center rounded-lg border-2 border-neutral-900 font-mono text-lg font-bold"
                    data-testid="key-answer"
                  >
                    {keys.join(',')}
                  </span>
                  <span className="text-center text-[9px] leading-tight text-neutral-500">
                    {isMultiAnswer(q) ? 'all of these' : 'answer'}
                  </span>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>

      <div className="mt-2 border-t-2 border-neutral-900 pt-3 text-center text-[10px] text-neutral-500">
        Answer key for sheet {sheet.code} · made with quizmill
      </div>
    </div>
  );
}
