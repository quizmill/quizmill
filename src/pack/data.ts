// Typed access to the ACTIVE learning pack's content.
// The raw content comes from `src/pack/source.ts`: by default the build-time
// pack at content/pack/{pack,questions,scenarios,concepts}.json (gitignored;
// seeded from content/pack-demo/ by scripts/ensure-pack.ts, swapped by
// `npm run pack:use <dir>`), or a pack injected at runtime via
// `src/pack/runtime.ts`. Validated against tools/pack/schema.ts before
// activation, so by the time it's here we trust the shape.

import {
  activeManifest,
  activeQuestions,
  activeScenarios,
  activeConcepts,
} from './source';
import { categoryIcon } from './category-icon';
import { buildLevels } from '@/lib/xp';

export type PackCategory = {
  key: string;
  label: string;
  shortLabel?: string;
  /** Bespoke emoji icon; falls back to a deterministic one by order. */
  icon?: string;
  weight?: number;
};

/** An optional pack-defined level band (Year, CEFR, …) — the engine
 *  carries no domain terminology; the pack supplies key + label. */
export type PackLevel = {
  key: string;
  label: string;
};

/** A named paper — a set of questions sat as a whole and printable as
 *  one sheet (a published practice paper, an exam mock). Unordered, many,
 *  grouped for display by `series`; the ordered ladder is `levels`. */
export type PackPaper = {
  key: string;
  label: string;
  /** Display group — the book or series the paper comes from. */
  series?: string;
  /** Owning category, when the paper belongs to one subject; absent for a
   *  paper that spans categories. */
  categoryKey?: string;
};

/** A "Question sources" legend entry, shown in Settings. */
export type PackSource = { label: string; name?: string; blurb?: string; url?: string };

/** Optional exam-readiness goal declared by the pack. */
export type PackExam = {
  label?: string;
  passPct: number;
  scaled?: boolean;
  questionCount?: number;
  /** Real exam length in minutes — presence switches on the timed sitting. */
  durationMinutes?: number;
  scope?: { level: string };
};

/** Optional reward mini-games declared by the pack. */
export type PackGames = {
  include?: string[];
};

/** Optional pack defaults for the device opt-in modes; true = on until
 *  the device switches it off. */
export type PackModes = {
  drive?: boolean;
  coach?: boolean;
  paper?: boolean;
};

/** Optional XP/levels progression declared by the pack. Presence enables;
 *  deliberately no options yet. */
export type PackProgression = Record<string, never>;

/** Optional upgrade pitch declared by the pack — a sampler's link to the
 *  paid course / full bank. Rendered as a card on Home and in Settings. */
export type PackUpgrade = {
  title: string;
  url: string;
  price?: string;
  blurb?: string;
  /** A hint: the pack a licence key entered here is expected to unlock —
   *  the fuller edition this pack is a taste of (see src/lib/unlock.ts). */
  packId?: string;
  /** Base URL of the author's own unlock endpoint, overriding the build's. */
  unlockUrl?: string;
};

/** Option keys, A–F (a question has 2–6 options; 4 keyed A–D is the common case). */
export type OptionKey = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

export type PackManifest = {
  /** The one accepted pack format — see tools/pack/schema.ts. */
  schemaVersion: 2;
  id: string;
  title: string;
  description: string;
  homeSubtitle: string;
  themeColor: string;
  categories: PackCategory[];
  levels?: PackLevel[];
  levelsLabel?: string;
  papers?: PackPaper[];
  papersLabel?: string;
  sources?: PackSource[];
  exam?: PackExam;
  games?: PackGames;
  progression?: PackProgression;
  upgrade?: PackUpgrade;
  /** Default visual look; 'poster' = the loud campaign style. */
  look?: 'classic' | 'poster';
  modes?: PackModes;
  /** Story journeys over topics — see packJourneySchema. */
  journeys?: PackJourney[];
};

export type PackJourneyStop = {
  title: string;
  story: string;
  /** Concept ids studied at this stop. */
  topics: string[];
};

export type PackJourney = {
  category: string;
  title: string;
  emoji?: string;
  /** Pack-relative illustration path (assets/). */
  image?: string;
  imageAlt?: string;
  intro: string;
  stops: PackJourneyStop[];
  ending?: string;
};

export type PackScenario = {
  id: string;
  title: string;
  stem?: string;
  tags?: string[];
};

export type PackConceptExample = {
  question: string;
  steps?: string[];
  answer: string;
};

/** A short teaching card, surfaced after a wrong answer (linked by a
 *  question's conceptId). Body is rendered as McqMarkdown. */
export type PackConcept = {
  id: string;
  title: string;
  body: string;
  example?: PackConceptExample;
  commonMistakes?: string[];
  /** An explainer video for the lesson page. */
  video?: { url: string; title?: string; channel?: string };
  tags?: string[];
};

export type PackOption = {
  key: OptionKey;
  text: string;
  image?: string;
  /** Short per-option verdict, rendered inline under the option in feedback. */
  explanation?: string;
};

/** A row of a matching question — a statement or item to assign a choice. */
export type PackMatchRow = {
  key: string;
  text: string;
  /** Short reason for this row's answer, shown under it in feedback. */
  explanation?: string;
};

/** One of the shared choices every row of a matching question picks from. */
export type PackMatchChoice = { key: string; text: string };

/** One matching pick, "row=choice". Row and choice keys are slugs, so the
 *  `=` and the `,` that joins picks on an attempt never collide. */
export type MatchPick = `${string}=${string}`;

/** What the runners keep in their selection array: option keys for a
 *  single/multi-answer question, one `MatchPick` per row for a matching
 *  question. Persisted comma-joined either way (Attempt.selectedAnswer). */
export type AnswerKey = OptionKey | MatchPick;

export type PackQuestion = {
  id: string;
  categoryKey: string;
  scenarioId?: string;
  conceptId?: string;
  level?: string;
  /** The manifest paper this question is part of, if any. */
  paperId?: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  prompt: string;
  image?: string;
  /** The answer options — absent on a matching question (`rows`). */
  options?: PackOption[];
  /** Matching question: rows, each answered with one of `choices`, keyed
   *  by `correctMatch` (row key → choice key). Mutually exclusive with
   *  options/correctKey(s). */
  rows?: PackMatchRow[];
  choices?: PackMatchChoice[];
  correctMatch?: Record<string, string>;
  /** Single-answer key. Present unless the question is multi-answer. */
  correctKey?: OptionKey;
  /** Multi-answer keys ("select all that apply") — mutually exclusive with
   *  correctKey. Present only on multi-answer questions. */
  correctKeys?: OptionKey[];
  explanation: string;
  source: 'original' | 'generated' | 'curated';
  sourceRef?: string;
  reviewStatus: 'draft' | 'reviewed' | 'approved';
  tags?: string[];
  /** Set on questions generated from a learner's note — the question the
   *  note was left on + the note text. Soft reference; the original may
   *  have left the pack. */
  generatedFrom?: { questionId: string; note: string };
};

/** True when a question has two or more correct answers (select-all). */
export function isMultiAnswer(q: Pick<PackQuestion, 'correctKeys'>): boolean {
  return Array.isArray(q.correctKeys) && q.correctKeys.length > 0;
}

/**
 * The question's correct answer key(s), normalised to an array so the
 * runner and UI can treat single- and multi-answer questions uniformly.
 * A single-answer question yields `[correctKey]`; a multi-answer question
 * yields `correctKeys`.
 */
export function correctKeysOf(
  q: Pick<PackQuestion, 'correctKey' | 'correctKeys'>,
): OptionKey[] {
  if (q.correctKeys && q.correctKeys.length > 0) return q.correctKeys;
  return q.correctKey ? [q.correctKey] : [];
}

/** True for a matching question (rows × shared choices). */
export function isMatching(q: Pick<PackQuestion, 'rows'>): boolean {
  return Array.isArray(q.rows) && q.rows.length > 0;
}

/** The selection entry for picking `choice` on `row`. */
export function matchPick(row: string, choice: string): MatchPick {
  return `${row}=${choice}`;
}

/** Row key → picked choice key, read from a selection (or a stored
 *  attempt's split `selectedAnswer`). Entries that aren't picks — option
 *  keys — are ignored; a later pick for a row wins. Null-prototype, so a
 *  row keyed `constructor` (a valid slug) reads unanswered until picked. */
export function matchPicksOf(selected: readonly string[]): Record<string, string> {
  const picks: Record<string, string> = Object.create(null);
  for (const s of selected) {
    const at = s.indexOf('=');
    if (at > 0) picks[s.slice(0, at)] = s.slice(at + 1);
  }
  return picks;
}

/**
 * Every key a fully right answer selects: the option key(s) of a single-
 * or multi-answer question, or one `row=choice` pick per row, in row
 * order, for a matching question. Grading is set-equality against this.
 */
export function answerKeysOf(
  q: Pick<PackQuestion, 'correctKey' | 'correctKeys' | 'rows' | 'correctMatch'>,
): AnswerKey[] {
  if (isMatching(q)) {
    return (q.rows ?? []).map((r) => matchPick(r.key, q.correctMatch?.[r.key] ?? ''));
  }
  return correctKeysOf(q);
}

export const packManifest = activeManifest;
export const packLevels = packManifest.levels ?? [];
export const packSources = packManifest.sources ?? [];
/** The pack's exam-readiness goal, if it declares one. */
export const packExam = packManifest.exam;

/** The pack's reward-games config, if it switches them on. */
export const packGames = packManifest.games;
/** Whether this pack ships the reward mini-games at all. */
export const gamesEnabled = packGames !== undefined;

/** Whether this pack opts into the XP/levels progression. Off (the
 *  default) means no XP, no levels, no level card — zero footprint. */
export const progressionEnabled = packManifest.progression !== undefined;

/** The XP ladder, scaled to THIS pack's bank size — Master Miller ≈
 *  every question first-answered correctly. See buildLevels. */
export const PACK_XP_LEVELS = buildLevels(activeQuestions.length);

export const packQuestions = activeQuestions;

/** Manifest level keys in ladder order (used by the adaptive level nudge). */
export const packLevelKeys = packLevels.map((l) => l.key);

/** Level key → label, for the per-question metadata chips. */
export const PACK_LEVEL_LABEL: Record<string, string> = Object.fromEntries(
  packLevels.map((l) => [l.key, l.label]),
);

/** Question id → its level band. Attempts store only the category, so the
 *  level-aware stats (e.g. the nudge) join back through this. */
export const PACK_LEVEL_BY_QUESTION_ID: Record<string, string> = Object.fromEntries(
  packQuestions.flatMap((q) => (q.level ? [[q.id, q.level] as const] : [])),
);

/** Level key → chip tone, assigned by declaration order (e.g. y4→green … exam→slate). */
const LEVEL_TONES = [
  'bg-success-100 text-success-700 ring-success-500/30',
  'bg-brand-100 text-brand-800 ring-brand-500/30',
  'bg-warn-100 text-warn-700 ring-warn-500/30',
  'bg-ink-200 text-ink-700 ring-ink-400/30',
];
export const PACK_LEVEL_TONE: Record<string, string> = Object.fromEntries(
  packLevels.map((l, i) => [l.key, LEVEL_TONES[i % LEVEL_TONES.length]]),
);

/** The pack's named papers, in manifest order (empty when it has none). */
export const packPapers: PackPaper[] = packManifest.papers ?? [];
/** What the pack calls its papers — the heading of their list. */
export const packPapersLabel = packManifest.papersLabel ?? 'Papers';

/** Paper key → paper, for the practice route and the sheet picker. */
export const PACK_PAPER_BY_KEY: Record<string, PackPaper> = Object.fromEntries(
  packPapers.map((p) => [p.key, p]),
);

/** Question id → its paper key. Attempts store only the category, so
 *  per-paper progress joins back through this. */
export const PACK_PAPER_BY_QUESTION_ID: Record<string, string> = Object.fromEntries(
  packQuestions.flatMap((q) => (q.paperId ? [[q.id, q.paperId] as const] : [])),
);
export const packScenarios = activeScenarios;

/** The pack's concept cards, in file order (the Topics page's order). */
export const packConcepts = activeConcepts;

/** Concept lookup by id, for the post-answer "Learn" card. */
export const PACK_CONCEPT_BY_ID: Record<string, PackConcept> = Object.fromEntries(
  activeConcepts.map((c) => [c.id, c]),
);

/** Chip-friendly label per category key. */
export const PACK_CATEGORY_LABEL: Record<string, string> = Object.fromEntries(
  packManifest.categories.map((c) => [c.key, c.shortLabel ?? c.label]),
);

/**
 * What a paper sheet (or a sitting) is OF, for its headings: the paper's
 * series and label when it is a whole named paper, otherwise its category
 * and, when it was composed with one, its level band. A cross-category
 * paper carries the `paper` pseudo-subject as categoryKey, which never
 * shows — the paper label does.
 */
export function sheetScopeLabel(s: {
  categoryKey: string;
  level?: string;
  paperId?: string;
}): string {
  if (s.paperId) {
    const paper = PACK_PAPER_BY_KEY[s.paperId];
    if (paper) return paper.series ? `${paper.series} · ${paper.label}` : paper.label;
    return s.paperId;
  }
  const category = PACK_CATEGORY_LABEL[s.categoryKey] ?? s.categoryKey;
  return s.level ? `${category} · ${PACK_LEVEL_LABEL[s.level] ?? s.level}` : category;
}

/** Question by id, for joining stored history back to the content. */
export const PACK_QUESTION_BY_ID: ReadonlyMap<string, PackQuestion> = new Map(
  packQuestions.map((q) => [q.id, q]),
);

/**
 * Whether the ACTIVE pack content contains this question. History can be
 * wider than the content: attempts are stored and synced per pack id, and
 * one id may have a fuller edition (a licence key unlocks it —
 * src/lib/packLibrary.ts) or a question retired since. Those rows stay in
 * storage and keep earning what they earned (XP, streak); anything that
 * counts, lists or queues QUESTIONS scopes through this, so the numbers
 * never exceed the bank and nothing points at a question the app can't
 * show.
 */
export function hasPackQuestion(questionId: string): boolean {
  return PACK_QUESTION_BY_ID.has(questionId);
}

/**
 * Whether a question counts toward exam readiness. When the exam declares a
 * `scope.level` only questions in that level band count (a pack mixing exam
 * and non-exam material); otherwise the whole bank is in scope — the bank
 * on screen, not every question the history has seen (`hasPackQuestion`).
 */
export function examInScope(questionId: string): boolean {
  const level = packExam?.scope?.level;
  if (!level) return hasPackQuestion(questionId);
  return PACK_LEVEL_BY_QUESTION_ID[questionId] === level;
}

/** In-scope question count per category key — the readiness coverage
 *  denominator. Computed once over the bank. */
export const EXAM_AVAILABLE_BY_CATEGORY: Record<string, number> = (() => {
  const counts: Record<string, number> = {};
  for (const q of packQuestions) {
    if (!examInScope(q.id)) continue;
    counts[q.categoryKey] = (counts[q.categoryKey] ?? 0) + 1;
  }
  return counts;
})();

/**
 * Per-category colour, so the home screen reads as more than a grey list.
 * Assigned by declaration order from a calm cycle (blue → green → amber →
 * slate), the same auto-by-order scheme as the level tones — fully generic,
 * no manifest field. `card` tints the category card, `badge`/`arrow` keep
 * the accents on-tone, and `fill` is the deeper tint that grows across the
 * card as the category is covered.
 */
export type CategoryTone = { card: string; badge: string; arrow: string; fill: string };
const CATEGORY_TONES: CategoryTone[] = [
  {
    card: 'border-brand-500/20 bg-brand-50 hover:border-brand-500/40',
    badge: 'bg-brand-100 text-brand-700',
    arrow: 'text-brand-400 group-hover:text-brand-600',
    fill: 'bg-brand-100',
  },
  {
    card: 'border-success-500/20 bg-success-50 hover:border-success-500/40',
    badge: 'bg-success-100 text-success-700',
    arrow: 'text-success-500 group-hover:text-success-700',
    fill: 'bg-success-100',
  },
  {
    card: 'border-warn-500/20 bg-warn-50 hover:border-warn-500/40',
    badge: 'bg-warn-100 text-warn-700',
    arrow: 'text-warn-500 group-hover:text-warn-700',
    fill: 'bg-warn-100',
  },
  {
    card: 'border-ink-400/25 bg-ink-50 hover:border-ink-400/50',
    badge: 'bg-ink-200 text-ink-700',
    arrow: 'text-ink-400 group-hover:text-ink-600',
    fill: 'bg-ink-200',
  },
];
export const PACK_CATEGORY_TONE: Record<string, CategoryTone> = Object.fromEntries(
  packManifest.categories.map((c, i) => [c.key, CATEGORY_TONES[i % CATEGORY_TONES.length]]),
);

/**
 * Per-category icon (emoji), keyed by category key — the authored
 * manifest `icon` or a deterministic fallback by declaration order. The
 * same value is used for the category's mastery sticker (see
 * `buildAchievements`), so card and sticker always match.
 */
export const PACK_CATEGORY_ICON: Record<string, string> = Object.fromEntries(
  packManifest.categories.map((c, i) => [c.key, categoryIcon(c, i)]),
);
