import { z } from 'zod';

/**
 * Learning-pack format (schemaVersion 2).
 *
 * A pack is a directory of JSON files that fully describes one
 * deployable practice app:
 *
 *   pack.json        manifest — identity, branding, categories
 *   questions.json   the MCQ bank
 *   scenarios.json   optional shared scenario stems (may be `[]` / absent)
 *   concepts.json    optional teaching cards (may be `[]` / absent)
 *   assets/          optional images referenced by `image` paths
 *   assets/icon.svg  optional app icon for the pack's build (replaces the
 *                    generated initials-on-theme-colour icon); may bring
 *                    `icon-maskable.svg` (full-bleed, for launchers that
 *                    cut their own shape) and `icon.png` (the iOS
 *                    home-screen tile, 180 × 180) along
 *
 * The shape is a generalised MCQ format proven by several hundred
 * imported/generated questions in the engine's ancestor project; categories
 * are declared in the manifest and cross-checked by `validatePack`,
 * not hard-coded.
 *
 * There is exactly one accepted `schemaVersion`, 2, and the validator is
 * strict about it: the original v1 (exactly 4 options A–D, no images,
 * concepts or levels) is a subset of v2, so a pack that still declares 1
 * only has to change the number. Nothing is gated on the version beyond
 * the literal — every block below is optional and additive, which is what
 * lets v2 stay a single format. A later schema bump must keep reading 2
 * (`z.union` the literals and gate the new shape on the value).
 *
 * Questions carry 2–6 options keyed A–F in order — true/false, 5-option
 * exam papers, etc. Multi-answer questions ("select all that apply") are
 * additive: a question carries either `correctKey` (one answer) or
 * `correctKeys` (two or more), never both. Matching questions are additive
 * too: `rows` × a shared set of `choices`, keyed by `correctMatch` (one
 * choice per row), in place of `options` — never alongside them.
 *
 * Packs are PRIVATE by default: the active pack lives at gitignored
 * `content/pack/`, authored packs under gitignored `packs/`. Only the
 * demo pack (`content/pack-demo/`) and the home app's starter pack
 * (`content/pack-start/`) are committed.
 */

const slug = /^[a-z0-9][a-z0-9-]*$/;

/**
 * A pack-relative image asset path. Lives in the pack's `assets/`
 * directory and is served from `/pack-assets/` at build time. Must be a
 * plain relative path with an image extension — no leading slash, no URL,
 * no `..` traversal.
 */
export const packImagePathSchema = z
  .string()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._/-]*\.(svg|png|jpe?g|gif|webp)$/i,
    'must be a relative image path ending in .svg/.png/.jpg/.gif/.webp',
  )
  .refine((p) => !p.includes('..'), { message: 'must not contain ".."' });

export const packCategorySchema = z.object({
  /** Stable key — used in URLs, storage rows, and questions' categoryKey. */
  key: z.string().regex(slug).max(40),
  label: z.string().min(2).max(80),
  /** Chip-friendly short label; falls back to `label`. */
  shortLabel: z.string().min(1).max(24).optional(),
  /** Optional bespoke icon — a single emoji shown on the category card and
   *  its mastery sticker. Falls back to a deterministic emoji by order. */
  icon: z.string().min(1).max(8).optional(),
  /** Optional selection weight, e.g. an exam blueprint percentage. */
  weight: z.number().positive().max(1).optional(),
});

export const packLevelSchema = z.object({
  /** Stable key — referenced by a question's `level`. */
  key: z.string().regex(slug).max(40),
  label: z.string().min(1).max(40),
});

/**
 * A named paper (additive): a published practice paper, a mock exam, a
 * worksheet — any set of questions a learner sits AS A WHOLE and may
 * print as one sheet. Papers are the pack's second grouping axis next to
 * `levels`, and the two are deliberately different shapes (#194):
 * levels are a SHORT ORDERED difficulty ladder the learner climbs (the
 * adaptive nudge walks it, the timed exam deals from its top rung);
 * papers are MANY, UNORDERED and NAMED, grouped for display by `series`.
 * Putting papers into `levels` made "Paper 2" read as the rung above
 * "Paper 1" and ran out of the 8 slots — so they get their own block.
 */
export const packPaperSchema = z.object({
  /** Stable key — referenced by a question's `paperId`. */
  key: z.string().regex(slug).max(40),
  /** How the paper is listed, e.g. "Paper 1", "Practice exam 2",
   *  "Familiarisation 1". Keep the series name in `series`. */
  label: z.string().min(1).max(60),
  /** Optional display group: the book or series the paper comes from
   *  ("Series A 10–11"). Papers sharing a series list together, in
   *  manifest order; papers without one list ungrouped. */
  series: z.string().min(1).max(60).optional(),
  /** Optional owning category (a manifest category key) for a paper that
   *  belongs to one subject — "Maths Paper 1" and "English Paper 1" are
   *  different books. Every question in the paper must then carry that
   *  categoryKey. Omit for a paper that spans categories (an exam mock). */
  categoryKey: z.string().regex(slug).max(40).optional(),
});

export const packSourceSchema = z.object({
  /** Short chip label shown in the legend, e.g. "GL", "MIT", "Original". */
  label: z.string().min(1).max(24),
  /** Display name, often with a count — e.g. "connectry-io (390)". */
  name: z.string().min(1).max(80).optional(),
  /** One-line description of where the questions came from. */
  blurb: z.string().max(300).optional(),
  /** Link to the source — repo, licence, or publisher. */
  url: z.string().url().optional(),
});

/**
 * Optional exam-readiness goal (additive). When
 * present, the engine estimates "are you ready to sit this?" from the
 * learner's first-attempt accuracy, blueprint-weighted across the pack's
 * categories (their `weight`s), and surfaces it on the Progress page.
 * Absent → no readiness UI, exactly as today.
 */
export const packExamSchema = z.object({
  /** What the goal is called in the UI, e.g. "CCA-F exam". */
  label: z.string().min(2).max(60).optional(),
  /** Pass threshold as a percentage (1–100). For scaled exams this is the
   *  nominal target — see `scaled`. */
  passPct: z.number().min(1).max(100),
  /** True when the real exam reports a SCALED score (the raw→scaled mapping
   *  isn't public). The estimate is then shown with an explicit caveat —
   *  we estimate raw accuracy, not the scaled result. */
  scaled: z.boolean().optional(),
  /** Number of questions on the real exam, if known. Shown on the
   *  readiness panel, and — with `durationMinutes` — sizes the timed
   *  sitting (capped at the questions available). */
  questionCount: z.number().int().positive().max(1000).optional(),
  /** Length of the real exam in minutes. Setting it switches on the
   *  TIMED EXAM: a sitting at the real exam's pace, dealt from the
   *  pack's hardest level (`scope.level` when declared, otherwise the
   *  last declared level, otherwise the whole bank), with a countdown
   *  the learner can pause and no feedback until the end. When the
   *  sitting is smaller than `questionCount` the time is pro-rated so
   *  the seconds-per-question match the real thing. Absent → no timed
   *  exam anywhere, exactly as today. */
  durationMinutes: z.number().int().positive().max(600).optional(),
  /** Restrict readiness to questions in this level band (must reference a
   *  manifest level key). Use when a pack mixes exam and non-exam material
   *  — e.g. only `level: "exam"` questions count toward readiness. */
  scope: z.object({ level: z.string().regex(slug).max(40) }).optional(),
});

/**
 * The built-in reward mini-games a pack may switch on, by id. Kept in
 * sync with the engine's game registry (src/lib/games/registry.ts) — this
 * literal is the validator's source of truth for valid game ids.
 */
export const GAME_IDS = [
  'snake',
  'tile-puzzle',
  'memory',
  'whack',
  'pong',
  'dodger',
  'tetris',
] as const;
export const gameIdSchema = z.enum(GAME_IDS);

/**
 * Optional reward mini-games (additive). When present, a practice round
 * with half or more right earns one game, played on the results screen
 * until game over; the full arcade also hides behind the version-pill
 * easter egg in Settings, free to play. Absent → no games anywhere,
 * exactly as today.
 */
export const packGamesSchema = z.object({
  /** Restrict to a subset of the built-in games (by id). Omit → all of
   *  them. Use to give a serious-exam pack a smaller, calmer set. */
  include: z.array(gameIdSchema).min(1).max(GAME_IDS.length).optional(),
});

/**
 * Optional XP/levels progression (additive).
 * Presence enables the accumulating progression layer — XP derived from
 * the attempt history, a bounded named-level ladder, a level card on
 * Home. Built for kids' packs; deliberately has no options yet (no
 * tuning knobs a pack could use to make it grabbier). Absent → no XP or
 * levels anywhere, exactly as today.
 */
export const packProgressionSchema = z.object({});

/**
 * Optional upgrade pitch (additive). A free or
 * sampler pack points at the paid course / full bank it is a taste of: the
 * app renders one card on Home (below the practice loop) and one in
 * Settings, linking out to `url` with `?ref=<packId>-<home|settings>`
 * appended so the destination can tell where the tap came from.
 * Deliberately generic — the engine knows no shop or price list; the pack
 * supplies the words. Absent → no card anywhere, exactly as today.
 */
export const packUpgradeSchema = z.object({
  /** Card headline, e.g. "Get the full course". */
  title: z.string().min(3).max(80),
  /** Where the card links. Must be https — it opens in a new tab and the
   *  ref param is appended, so a bare or non-web URL is an authoring slip.
   *  Each tap adds a fresh `claim=` too; the url MAY answer
   *  `POST { claim }` with `{ status: pending | paid (+ key) | revoked }`
   *  so a purchase unlocks the installed app that started it — see
   *  src/lib/upgradeClaim.ts. GET stays the checkout either way. */
  url: z
    .string()
    .url()
    .refine((u) => u.startsWith('https://'), { message: 'must be an https URL' }),
  /** Free-form price label shown as a pill, e.g. "£15", "$29/yr", "Free trial". */
  price: z.string().min(1).max(24).optional(),
  /** One or two sentences on what the upgrade adds. */
  blurb: z.string().min(1).max(240).optional(),
  /** A hint for licence unlock: the id of the pack a key entered in this
   *  app is expected to unlock — the fuller edition this pack is a taste
   *  of. The app sends it as `pack=` so the service refuses a key for any
   *  other pack, and refuses any other bundle itself. Without it the key
   *  alone says which pack (the bundle's manifest does). Both optional:
   *  the /unlock route and "Have a licence key?" exist in every build.
   *  It may be this pack's OWN id: one pack id with two editions, where
   *  the key fetches a superset of these questions under the same id and
   *  the learner's progress carries straight over (src/lib/packLibrary.ts). */
  packId: z.string().regex(slug).max(40).optional(),
  /** Base URL of the author's own unlock endpoint (https), overriding the
   *  build's default service. The app calls
   *  `<unlockUrl>/v1/unlock?key=<licence-key>[&pack=<packId>]` and expects
   *  a pack bundle (200), a refusal text (403 `{ error }`) or 404. How keys
   *  are issued is the author's business — the engine never learns. */
  unlockUrl: z
    .string()
    .url()
    .refine((u) => u.startsWith('https://'), { message: 'must be an https URL' })
    .optional(),
});

/**
 * Optional pack defaults for the occasional practice modes (additive).
 * Drive, Coach and Paper are device opt-ins (Settings → This device); a
 * mode set true here starts ON on a device that has not touched its
 * switch, and the device's own choice wins either way — the same shape
 * as `look`. Absent or false → off until switched on, exactly as today.
 * The timed exam is not here: `exam.durationMinutes` switches that on.
 */
export const packModesSchema = z.object({
  /** Drive mode: the hands-free voice quiz. */
  drive: z.boolean().optional(),
  /** Coach mode: replay past sessions together, nothing recorded. */
  coach: z.boolean().optional(),
  /** Paper practice: print a worksheet, mark it back in. */
  paper: z.boolean().optional(),
});

/**
 * Optional story journeys (additive). A journey lays one category's
 * topics out as stops along a story: an intro, then a passage per stop,
 * each naming the topics (concept ids) studied there, and an optional
 * ending. A stop is cleared once every one of its topics has a star, and
 * a stop's passage is revealed once the stops before it are cleared — so
 * the story is the reward for learning, and nothing else gates on it:
 * every topic stays open whatever the story has reached. Progress is the
 * topics' own stars; a journey stores nothing. Absent → the Topics page
 * lists topics plainly, exactly as today.
 */
export const packJourneyStopSchema = z.object({
  /** The stop's name on the path, e.g. "The grain ledger". */
  title: z.string().min(1).max(60),
  /** The passage revealed on reaching this stop. Plain text; blank lines
   *  split paragraphs. */
  story: z.string().min(1).max(700),
  /** Concept ids studied at this stop, in order. Each must be a topic of
   *  the journey's category and may sit in only one stop. */
  topics: z.array(z.string().regex(slug).max(60)).min(1).max(12),
});

export const packJourneySchema = z.object({
  /** The category whose topics this journey lays out (one journey each). */
  category: z.string().regex(slug).max(40),
  /** The journey's name, e.g. "The bakers of Rome". */
  title: z.string().min(3).max(60),
  /** One emoji as the journey's badge. */
  emoji: z.string().min(1).max(8).optional(),
  /** An illustration shown above the journey, from the pack's `assets/`.
   *  Drawn wide: it is shown about twice as wide as it is tall. */
  image: packImagePathSchema.optional(),
  /** What the illustration shows, for screen readers. Without it the
   *  image is treated as decoration. */
  imageAlt: z.string().min(1).max(160).optional(),
  /** Scene-setting passage, shown from the start. */
  intro: z.string().min(1).max(700),
  stops: z.array(packJourneyStopSchema).min(1).max(20),
  /** Closing passage, revealed once every stop is cleared. */
  ending: z.string().min(1).max(700).optional(),
});

export const packManifestSchema = z
  .object({
    /** The one accepted format version — see the file header. A pack
     *  still declaring 1 just needs the number changed. */
    schemaVersion: z.literal(2, {
      message: 'must be 2 — the only pack format the engine reads (a 4-option A–D bank is v2 too; just change the number)',
    }),
    /** Pack identifier (slug). Becomes part of file paths — keep stable. */
    id: z.string().regex(slug).max(40),
    /** App title (tab title / home H1). */
    title: z.string().min(3).max(60),
    /** One-line <meta description>. */
    description: z.string().min(10).max(200),
    /** Greeting under the H1 on the home page. */
    homeSubtitle: z.string().min(3).max(120),
    /** PWA theme colour, e.g. "#1e3a5f". */
    themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    categories: z.array(packCategorySchema).min(1).max(12),
    /** Optional ordered "level" bands — a coarse axis above difficulty
     *  you can filter practice by (Year groups, CEFR levels, …). Questions
     *  tag one via `level`; declare none and there's no filter, as today.
     *  This is a LADDER, easiest first: the adaptive nudge suggests the
     *  adjacent rung and the timed exam deals from the last one. Keep it
     *  short — named papers and mocks belong in `papers`, not here. */
    levels: z.array(packLevelSchema).min(1).max(8).optional(),
    /** What the pack calls its level dimension, shown as the filter's
     *  label (e.g. "Year", "Grade", "CEFR"). Defaults to "Level". The
     *  engine ships no domain terminology — the pack names its own axis. */
    levelsLabel: z.string().min(1).max(24).optional(),
    /** Optional named papers — see packPaperSchema. Questions join one
     *  via `paperId`; the app lists them (grouped by `series`) as sets to
     *  practise whole and to print as one sheet in bank order. */
    papers: z.array(packPaperSchema).min(1).max(100).optional(),
    /** What the pack calls its papers, as the heading of their list on
     *  Home and in Paper practice (e.g. "Papers", "Practice exams",
     *  "Mock tests"). Defaults to "Papers". */
    papersLabel: z.string().min(1).max(24).optional(),
    /** Optional "Question sources" legend, rendered in Settings —
     *  where the bank's questions come from: repos, licences, credits. */
    sources: z.array(packSourceSchema).max(12).optional(),
    /** Optional exam-readiness goal — see packExamSchema. */
    exam: packExamSchema.optional(),
    /** Default visual look for this pack's app: 'poster' ships the loud
     *  quizmill.dev campaign style (kids' packs). Device Settings can
     *  override either way; omit for the calm classic UI. */
    look: z.enum(['classic', 'poster']).optional(),
    /** Optional default-on practice modes — see packModesSchema. */
    modes: packModesSchema.optional(),
    /** Optional reward mini-games — see packGamesSchema. */
    games: packGamesSchema.optional(),
    /** Optional XP/levels progression — see packProgressionSchema. */
    progression: packProgressionSchema.optional(),
    /** Optional upgrade pitch card — see packUpgradeSchema. */
    upgrade: packUpgradeSchema.optional(),
    /** Optional story journeys over topics — see packJourneySchema. */
    journeys: z.array(packJourneySchema).min(1).max(12).optional(),
  })
  .superRefine((m, ctx) => {
    const keys = m.categories.map((c) => c.key);
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: 'custom', message: 'category keys must be unique' });
    }
    if (m.levels) {
      const levelKeys = m.levels.map((l) => l.key);
      if (new Set(levelKeys).size !== levelKeys.length) {
        ctx.addIssue({ code: 'custom', message: 'level keys must be unique' });
      }
    }
    if (m.papers) {
      const paperKeys = m.papers.map((p) => p.key);
      if (new Set(paperKeys).size !== paperKeys.length) {
        ctx.addIssue({ code: 'custom', message: 'paper keys must be unique' });
      }
      m.papers.forEach((p, i) => {
        if (p.categoryKey !== undefined && !keys.includes(p.categoryKey)) {
          ctx.addIssue({
            code: 'custom',
            path: ['papers', i, 'categoryKey'],
            message: `categoryKey "${p.categoryKey}" not declared in categories`,
          });
        }
      });
    }
  });

export const packOptionKeySchema = z.enum(['A', 'B', 'C', 'D', 'E', 'F']);

export const packOptionSchema = z.object({
  key: packOptionKeySchema,
  /** Visible label, or — for image-answer questions — the image's alt text. */
  text: z.string().min(1).max(800),
  /** Optional answer image. When any option has one, all must (an
   *  image-answer question, e.g. Non-Verbal Reasoning) — see superRefine. */
  image: packImagePathSchema.optional(),
  /** Optional one- or two-sentence verdict on THIS option ("Second from
   *  the Sun, not first"), shown inline under it once the answer is
   *  checked. Keep the full reasoning in the question's `explanation`;
   *  this is the per-option footnote, so it is capped short. Explain
   *  only the options worth a word — a bare distractor can stay bare. */
  explanation: z.string().min(1).max(300).optional(),
});

/** A row or choice key in a matching question: a short slug ("1", "yes",
 *  "model-stage"). Never `=` or `,` — an attempt stores the picks as
 *  "row=choice,row=choice". */
const matchKeySchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'must be a lowercase slug (letters, digits, dashes)')
  .max(24);

/** One row of a matching question — the statement or item the learner
 *  assigns a choice to. */
export const packMatchRowSchema = z.object({
  key: matchKeySchema,
  text: z.string().min(1).max(400),
  /** Optional one- or two-sentence reason for THIS row's answer, shown
   *  under the row once checked — the matching analogue of an option's
   *  `explanation`. */
  explanation: z.string().min(1).max(300).optional(),
});

/** One of the shared choices every row of a matching question picks from
 *  ("Yes" / "No", or the categories of a classify item). */
export const packMatchChoiceSchema = z.object({
  key: matchKeySchema,
  text: z.string().min(1).max(60),
});

export const packScenarioSchema = z.object({
  id: z.string().regex(slug),
  title: z.string().min(5).max(120),
  /** Shared narrative across the scenario's questions. Optional — see
   *  the CCA scenario schema for the rationale. */
  stem: z.string().min(50).optional(),
  tags: z.array(z.string()).optional(),
});

export const packConceptExampleSchema = z.object({
  question: z.string().min(1).max(400),
  steps: z.array(z.string().min(1)).optional(),
  answer: z.string().min(1).max(200),
});

/** A video that teaches a concept — see `packConceptSchema.video`. */
export const packConceptVideoSchema = z.object({
  url: z
    .string()
    .url()
    .refine((u) => u.startsWith('https://'), { message: 'must be an https URL' }),
  /** The video's own title, shown on the lesson. */
  title: z.string().min(1).max(160).optional(),
  /** Who made it (the channel or site), shown as the credit. */
  channel: z.string().min(1).max(80).optional(),
});

/**
 * A short teaching card, in optional `concepts.json`. A question
 * links one by `conceptId`; the feedback panel surfaces it after a wrong
 * answer. `body` renders as McqMarkdown (paragraphs, code, links). A
 * concept with questions is also a TOPIC: the Topics page lists them in
 * file order under their category, each with its lesson and a practice
 * round of its own questions — so order them easiest first.
 */
export const packConceptSchema = z.object({
  id: z.string().regex(slug),
  title: z.string().min(3).max(120),
  body: z.string().min(20),
  example: packConceptExampleSchema.optional(),
  commonMistakes: z.array(z.string().min(1)).optional(),
  /** Optional explainer video for the lesson page (additive). A YouTube
   *  URL plays in place once tapped; any other https URL is a link out.
   *  The engine never fetches it — check it exists before you ship it. */
  video: packConceptVideoSchema.optional(),
  tags: z.array(z.string()).optional(),
});

export const packQuestionSchema = z
  .object({
    id: z.string().regex(slug),
    /** Must match a manifest category key — cross-checked in validatePack. */
    categoryKey: z.string().regex(slug),
    scenarioId: z.string().optional(),
    /** Optional teaching card shown after a wrong answer — cross-checked
     *  against concepts.json in validatePack. */
    conceptId: z.string().optional(),
    /** Optional level band — must reference a manifest level key. */
    level: z.string().optional(),
    /** Optional paper this question is part of — must reference a
     *  manifest `papers` key (cross-checked in validatePack). A paper's
     *  questions should sit together in bank order: that is the order the
     *  whole-paper sheet prints and numbers them in. */
    paperId: z.string().optional(),
    difficulty: z.union([
      z.literal(1),
      z.literal(2),
      z.literal(3),
      z.literal(4),
      z.literal(5),
    ]),
    /** Floor of 10 keeps junk out while allowing legitimately terse
     *  prompts like arithmetic ("What is 7 × 8?"). */
    prompt: z.string().min(10),
    /** Optional prompt image, shown above the options — e.g. an NVR
     *  figure or a diagram the question refers to. */
    image: packImagePathSchema.optional(),
    /** 2–6 options keyed A–F in order. True/false → 2; GL papers → 5.
     *  Absent on a matching question, which carries `rows` instead. */
    options: z.array(packOptionSchema).min(2).max(6).optional(),
    /** Matching question (additive): 2–10 rows, each answered with one
     *  of the shared `choices` — a Yes/No review of several statements,
     *  or a classify-each-row item. Carries `rows` + `choices` +
     *  `correctMatch` INSTEAD of `options` + `correctKey(s)`. Graded
     *  all-or-nothing like `correctKeys`: right only when every row is. */
    rows: z.array(packMatchRowSchema).min(2).max(10).optional(),
    /** The 2–6 choices every row of a matching question picks from. */
    choices: z.array(packMatchChoiceSchema).min(2).max(6).optional(),
    /** Matching key: row key → its correct choice key, one entry per row.
     *  A choice may be the answer for any number of rows. */
    correctMatch: z.record(z.string(), z.string()).optional(),
    /** Single-answer key. Exactly one of `correctKey` / `correctKeys` must
     *  be present — see superRefine. */
    correctKey: packOptionKeySchema.optional(),
    /** Multi-answer key ("select all that apply") — 2–6 distinct option
     *  keys, all correct (additive). Grading is
     *  set-equality: every listed key must be chosen and no other. Use
     *  `correctKey` for a single-answer question, `correctKeys` for two or
     *  more correct answers — never both. */
    correctKeys: z.array(packOptionKeySchema).min(2).max(6).optional(),
    /** Teaches WHY the answer is right (and ideally why distractors are
     *  wrong) — this is the pedagogical payload, don't skimp. */
    explanation: z.string().min(40),
    source: z.enum(['original', 'generated', 'curated']),
    sourceRef: z.string().optional(),
    reviewStatus: z.enum(['draft', 'reviewed', 'approved']),
    tags: z.array(z.string()).optional(),
    /** Provenance for a question generated from a learner's study note
     *  (the generate-questions-from-notes skill): the question the note
     *  was left on plus the note text at generation time. The app shows
     *  it in the answer panel and counts follow-ups on the Notes page.
     *  Deliberately a SOFT reference — the original question may later
     *  leave the pack, so it is not cross-validated (additive). */
    generatedFrom: z
      .object({
        questionId: z.string().min(1),
        note: z.string().min(1),
      })
      .optional(),
  })
  .superRefine((q, ctx) => {
    const hasOptions = q.options !== undefined;
    const isMatching =
      q.rows !== undefined || q.choices !== undefined || q.correctMatch !== undefined;
    if (hasOptions === isMatching) {
      ctx.addIssue({
        code: 'custom',
        message:
          'a question needs either options (+ correctKey/correctKeys) or rows (+ choices + correctMatch), not both',
      });
      return;
    }
    if (isMatching) {
      refineMatching(q, ctx);
      return;
    }
    const options = q.options ?? [];
    const keys = options.map((o) => o.key);
    // Keys must be exactly the contiguous prefix A,B,C… for the option
    // count — one each, no gaps or dupes (order in the array is free).
    const expected = ['A', 'B', 'C', 'D', 'E', 'F'].slice(0, options.length);
    const keySet = new Set<string>(keys);
    if (keySet.size !== keys.length || !expected.every((k) => keySet.has(k))) {
      ctx.addIssue({
        code: 'custom',
        message: `options must be keyed exactly ${expected.join(',')} (one each)`,
      });
    }
    // Exactly one answer key must be supplied: `correctKey` (single) or
    // `correctKeys` (multi). Both, or neither, is an authoring error.
    const hasSingle = q.correctKey !== undefined;
    const hasMulti = q.correctKeys !== undefined;
    if (hasSingle === hasMulti) {
      ctx.addIssue({
        code: 'custom',
        message: 'a question needs exactly one of correctKey or correctKeys',
      });
    }
    if (q.correctKey !== undefined && !keys.includes(q.correctKey)) {
      ctx.addIssue({ code: 'custom', message: 'correctKey must reference one of the options' });
    }
    if (q.correctKeys !== undefined) {
      const ck = q.correctKeys;
      if (new Set(ck).size !== ck.length) {
        ctx.addIssue({ code: 'custom', message: 'correctKeys must not contain duplicates' });
      }
      for (const k of ck) {
        if (!keys.includes(k)) {
          ctx.addIssue({
            code: 'custom',
            message: `correctKeys entry "${k}" must reference one of the options`,
          });
        }
      }
    }
    // Image options are all-or-nothing: a mix of image and text answers
    // renders inconsistently, and usually signals an authoring slip.
    const withImage = options.filter((o) => o.image).length;
    if (withImage > 0 && withImage !== options.length) {
      ctx.addIssue({
        code: 'custom',
        message: 'image options must be all-or-nothing (every option needs an image, or none)',
      });
    }
  });

/** The cross-field checks of a matching question: all three blocks
 *  present, unique keys, and a `correctMatch` that answers every row —
 *  and only the rows — with a declared choice. */
function refineMatching(
  q: {
    rows?: { key: string }[];
    choices?: { key: string }[];
    correctMatch?: Record<string, string>;
    correctKey?: string;
    correctKeys?: string[];
  },
  ctx: z.RefinementCtx,
): void {
  if (q.correctKey !== undefined || q.correctKeys !== undefined) {
    ctx.addIssue({
      code: 'custom',
      message: 'a matching question is keyed by correctMatch — drop correctKey/correctKeys',
    });
  }
  for (const field of ['rows', 'choices', 'correctMatch'] as const) {
    if (q[field] === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: [field],
        message: 'a matching question needs rows, choices and correctMatch',
      });
    }
  }
  const rows = q.rows ?? [];
  const choices = q.choices ?? [];
  const rowKeys = rows.map((r) => r.key);
  const choiceKeys = new Set(choices.map((c) => c.key));
  if (new Set(rowKeys).size !== rowKeys.length) {
    ctx.addIssue({ code: 'custom', path: ['rows'], message: 'row keys must be unique' });
  }
  if (choiceKeys.size !== choices.length) {
    ctx.addIssue({ code: 'custom', path: ['choices'], message: 'choice keys must be unique' });
  }
  const key = q.correctMatch;
  if (!key) return;
  for (const row of new Set(rowKeys)) {
    const choice = key[row];
    if (choice === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['correctMatch'],
        message: `row "${row}" has no answer in correctMatch`,
      });
    } else if (choices.length > 0 && !choiceKeys.has(choice)) {
      ctx.addIssue({
        code: 'custom',
        path: ['correctMatch'],
        message: `correctMatch row "${row}": choice "${choice}" is not one of the choices`,
      });
    }
  }
  for (const row of Object.keys(key)) {
    if (!rowKeys.includes(row)) {
      ctx.addIssue({
        code: 'custom',
        path: ['correctMatch'],
        message: `correctMatch names row "${row}", which is not one of the rows`,
      });
    }
  }
}

export type PackCategory = z.infer<typeof packCategorySchema>;
export type PackExam = z.infer<typeof packExamSchema>;
export type PackGames = z.infer<typeof packGamesSchema>;
export type PackUpgrade = z.infer<typeof packUpgradeSchema>;
export type GameId = z.infer<typeof gameIdSchema>;
export type PackLevel = z.infer<typeof packLevelSchema>;
export type PackPaper = z.infer<typeof packPaperSchema>;
export type PackSource = z.infer<typeof packSourceSchema>;
export type PackManifest = z.infer<typeof packManifestSchema>;
export type PackScenario = z.infer<typeof packScenarioSchema>;
export type PackConcept = z.infer<typeof packConceptSchema>;
export type PackQuestion = z.infer<typeof packQuestionSchema>;

export interface PackValidationResult {
  ok: boolean;
  errors: string[];
  /** Non-fatal issues worth fixing (e.g. a category with no questions). */
  warnings: string[];
}

/** The parsed JSON of a pack's files, before validation — what
 *  `readPackDir` returns and `validatePack` takes. The optional files
 *  are `undefined` when absent (not `[]`). */
export interface PackFiles {
  manifest: unknown;
  questions: unknown;
  scenarios?: unknown;
  concepts?: unknown;
}

/** Lowercase letters and digits only, so `very-hard`, `Very hard` and
 *  `VERY_HARD` all compare equal. */
const normaliseTag = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Whether a tag just names this level (by key or label, normalised). The
 * level already has its own chip, so such a tag shows the tier twice: the
 * question header drops it and the validator warns about it (#238).
 */
export function tagNamesLevel(tag: string, level: Pick<PackLevel, 'key' | 'label'>): boolean {
  const t = normaliseTag(tag);
  return t !== '' && (t === normaliseTag(level.key) || t === normaliseTag(level.label));
}

/**
 * Whole-pack validation: per-file schemas plus the cross-file checks a
 * single Zod schema can't express (unique ids, category/scenario/paper
 * references, weight sanity). Pure function over parsed JSON so it's
 * unit-testable and reusable by both the CLI and the use-pack script.
 */
export function validatePack(input: PackFiles): PackValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const manifest = packManifestSchema.safeParse(input.manifest);
  if (!manifest.success) {
    for (const issue of manifest.error.issues) {
      errors.push(`pack.json: ${issue.path.join('.') || '(root)'}: ${issue.message}`);
    }
  }

  if (!Array.isArray(input.questions)) {
    errors.push('questions.json: must be a JSON array');
  }
  const questions: PackQuestion[] = [];
  if (Array.isArray(input.questions)) {
    input.questions.forEach((raw, i) => {
      const q = packQuestionSchema.safeParse(raw);
      if (q.success) {
        questions.push(q.data);
      } else {
        const id =
          typeof raw === 'object' && raw !== null && 'id' in raw
            ? String((raw as { id: unknown }).id)
            : `#${i}`;
        for (const issue of q.error.issues) {
          errors.push(
            `questions.json[${id}]: ${issue.path.join('.') || '(root)'}: ${issue.message}`,
          );
        }
      }
    });
    if (input.questions.length === 0) {
      errors.push('questions.json: pack has no questions');
    }
  }

  const scenarios: PackScenario[] = [];
  if (input.scenarios !== undefined) {
    if (!Array.isArray(input.scenarios)) {
      errors.push('scenarios.json: must be a JSON array');
    } else {
      input.scenarios.forEach((raw, i) => {
        const s = packScenarioSchema.safeParse(raw);
        if (s.success) {
          scenarios.push(s.data);
        } else {
          for (const issue of s.error.issues) {
            errors.push(
              `scenarios.json[#${i}]: ${issue.path.join('.') || '(root)'}: ${issue.message}`,
            );
          }
        }
      });
    }
  }

  const concepts: PackConcept[] = [];
  if (input.concepts !== undefined) {
    if (!Array.isArray(input.concepts)) {
      errors.push('concepts.json: must be a JSON array');
    } else {
      input.concepts.forEach((raw, i) => {
        const c = packConceptSchema.safeParse(raw);
        if (c.success) {
          concepts.push(c.data);
        } else {
          const id =
            typeof raw === 'object' && raw !== null && 'id' in raw
              ? String((raw as { id: unknown }).id)
              : `#${i}`;
          for (const issue of c.error.issues) {
            errors.push(
              `concepts.json[${id}]: ${issue.path.join('.') || '(root)'}: ${issue.message}`,
            );
          }
        }
      });
    }
  }

  // Cross-file checks only make sense once per-file parses succeeded.
  if (manifest.success && questions.length > 0) {
    const seen = new Set<string>();
    for (const q of questions) {
      if (seen.has(q.id)) errors.push(`questions.json[${q.id}]: duplicate question id`);
      seen.add(q.id);
    }

    const categoryKeys = new Set(manifest.data.categories.map((c) => c.key));
    for (const q of questions) {
      if (!categoryKeys.has(q.categoryKey)) {
        errors.push(
          `questions.json[${q.id}]: categoryKey "${q.categoryKey}" not declared in pack.json categories`,
        );
      }
    }

    const scenarioIds = new Set(scenarios.map((s) => s.id));
    for (const q of questions) {
      if (q.scenarioId && !scenarioIds.has(q.scenarioId)) {
        errors.push(
          `questions.json[${q.id}]: scenarioId "${q.scenarioId}" not found in scenarios.json`,
        );
      }
    }

    const seenConcepts = new Set<string>();
    for (const c of concepts) {
      if (seenConcepts.has(c.id)) errors.push(`concepts.json[${c.id}]: duplicate concept id`);
      seenConcepts.add(c.id);
    }
    const conceptIds = new Set(concepts.map((c) => c.id));
    for (const q of questions) {
      if (q.conceptId && !conceptIds.has(q.conceptId)) {
        errors.push(
          `questions.json[${q.id}]: conceptId "${q.conceptId}" not found in concepts.json`,
        );
      }
    }

    // Journeys: one per category, over that category's topics (a concept
    // with questions, filed under the category most of them sit in — the
    // rule the Topics page groups by), each topic in at most one stop.
    const journeys = manifest.data.journeys ?? [];
    if (journeys.length > 0) {
      const categoryKeys = new Set(manifest.data.categories.map((c) => c.key));
      const tally = new Map<string, Map<string, number>>();
      for (const q of questions) {
        if (!q.conceptId) continue;
        const counts = tally.get(q.conceptId) ?? new Map<string, number>();
        counts.set(q.categoryKey, (counts.get(q.categoryKey) ?? 0) + 1);
        tally.set(q.conceptId, counts);
      }
      const topicCategory = (id: string): string | undefined => {
        let best: string | undefined;
        let bestCount = 0;
        for (const [key, n] of tally.get(id) ?? []) {
          if (n > bestCount) {
            best = key;
            bestCount = n;
          }
        }
        return best;
      };
      const seenCategories = new Set<string>();
      const placed = new Set<string>();
      for (const j of journeys) {
        const at = `pack.json: journeys[${j.category}]`;
        if (!categoryKeys.has(j.category)) {
          errors.push(`${at}: category not declared in categories`);
        }
        if (seenCategories.has(j.category)) {
          errors.push(`${at}: a category can have only one journey`);
        }
        seenCategories.add(j.category);
        for (const stop of j.stops) {
          for (const id of stop.topics) {
            if (!conceptIds.has(id)) {
              errors.push(`${at}: topic "${id}" not found in concepts.json`);
            } else if (!tally.has(id)) {
              errors.push(`${at}: topic "${id}" has no questions linking it`);
            } else if (topicCategory(id) !== j.category) {
              errors.push(
                `${at}: topic "${id}" belongs to category "${topicCategory(id)}", not "${j.category}"`,
              );
            }
            if (placed.has(id)) errors.push(`${at}: topic "${id}" is in more than one stop`);
            placed.add(id);
          }
        }
      }
    }

    const levelKeys = new Set((manifest.data.levels ?? []).map((l) => l.key));
    for (const q of questions) {
      if (q.level && !levelKeys.has(q.level)) {
        errors.push(
          `questions.json[${q.id}]: level "${q.level}" not declared in pack.json levels`,
        );
      }
    }
    // A tag that repeats the question's own level is redundant with the
    // level chip. The app hides it, so this is a warning, one line per pack.
    const levelByKey = new Map((manifest.data.levels ?? []).map((l) => [l.key, l]));
    const repeatsLevel = questions.filter((q) => {
      const level = q.level ? levelByKey.get(q.level) : undefined;
      return level !== undefined && (q.tags ?? []).some((t) => tagNamesLevel(t, level));
    });
    if (repeatsLevel.length > 0) {
      const ids = repeatsLevel.slice(0, 3).map((q) => q.id).join(', ');
      const more = repeatsLevel.length > 3 ? ', …' : '';
      const n = repeatsLevel.length;
      warnings.push(
        `questions.json: ${n} ${n === 1 ? 'question has tags' : 'questions have tags'} that repeat their level (${ids}${more}) — \`level\` is the tier; drop it from \`tags\``,
      );
    }

    const papers = manifest.data.papers ?? [];
    const paperByKey = new Map(papers.map((p) => [p.key, p]));
    for (const q of questions) {
      if (!q.paperId) continue;
      const paper = paperByKey.get(q.paperId);
      if (!paper) {
        errors.push(
          `questions.json[${q.id}]: paperId "${q.paperId}" not declared in pack.json papers`,
        );
      } else if (paper.categoryKey !== undefined && paper.categoryKey !== q.categoryKey) {
        errors.push(
          `questions.json[${q.id}]: categoryKey "${q.categoryKey}" differs from paper "${paper.key}" (category "${paper.categoryKey}") — a paper that spans categories should omit categoryKey`,
        );
      }
    }
    for (const p of papers) {
      // Positions of the paper's questions in bank order: the whole-paper
      // sheet prints and numbers them in that order, so a paper scattered
      // through questions.json prints in a different order than the
      // booklet it came from.
      const positions = questions.flatMap((q, i) => (q.paperId === p.key ? [i] : []));
      if (positions.length === 0) {
        warnings.push(
          `pack.json: paper "${p.key}" has no questions — it will list as an empty set`,
        );
      } else if (positions[positions.length - 1] - positions[0] + 1 !== positions.length) {
        warnings.push(
          `pack.json: paper "${p.key}" questions are not contiguous in questions.json — the printed sheet follows bank order, so keep a paper's questions together, in paper order`,
        );
      }
    }

    for (const c of manifest.data.categories) {
      if (!questions.some((q) => q.categoryKey === c.key)) {
        warnings.push(
          `pack.json: category "${c.key}" has no questions — its home card will be an empty state`,
        );
      }
    }

    const weights = manifest.data.categories
      .map((c) => c.weight)
      .filter((w): w is number => w !== undefined);
    if (weights.length > 0) {
      const sum = weights.reduce((a, b) => a + b, 0);
      if (weights.length !== manifest.data.categories.length) {
        warnings.push('pack.json: some categories have weights and some do not');
      } else if (Math.abs(sum - 1) > 0.01) {
        warnings.push(`pack.json: category weights sum to ${sum.toFixed(2)}, expected ~1.0`);
      }
    }

    const exam = manifest.data.exam;
    if (exam) {
      if (exam.scope && !levelKeys.has(exam.scope.level)) {
        errors.push(
          `pack.json: exam.scope.level "${exam.scope.level}" not declared in pack.json levels`,
        );
      }
      if (weights.length === 0) {
        warnings.push(
          'pack.json: exam goal set but no category weights — readiness will weight domains by bank size; add weights for an exam-blueprint estimate',
        );
      }
      const scope = exam.scope;
      if (scope) {
        const inScope = questions.filter((q) => q.level === scope.level).length;
        if (inScope === 0) {
          warnings.push(
            `pack.json: exam.scope.level "${scope.level}" matches no questions — readiness will have nothing to measure`,
          );
        }
      }
      if (exam.durationMinutes !== undefined) {
        // The timed sitting deals from the hardest level — mirror
        // src/pack/exam.ts so the author hears about an empty band here,
        // not from a learner tapping a card that leads nowhere.
        const levels = manifest.data.levels ?? [];
        const sittingLevel = scope?.level ?? levels[levels.length - 1]?.key;
        if (
          sittingLevel !== undefined &&
          !questions.some((q) => q.level === sittingLevel)
        ) {
          warnings.push(
            `pack.json: exam.durationMinutes set but level "${sittingLevel}" (the timed sitting's source) has no questions — the timed exam will be unavailable`,
          );
        }
        if (exam.questionCount === undefined) {
          warnings.push(
            'pack.json: exam.durationMinutes set without questionCount — the timed sitting will deal every question in its level; add questionCount to size it like the real exam',
          );
        }
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}
