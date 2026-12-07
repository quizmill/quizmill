/**
 * localStorage-backed persistence for sessions + attempts.
 *
 * Designed as a thin module rather than a class so it's easy to mock in
 * tests. The schema lives entirely client-side; the same data shape can
 * later be served by an HTTP API by swapping these functions out.
 *
 * SSR safety: every public function checks for `window` first. During the
 * static export build, the pages render with empty state; localStorage is
 * read once on mount via the hooks in `useStorage.ts`.
 */
import type { AppEvent, AppEventType, Attempt, Session } from '@/data/types';
import { APP_CONFIG } from '@/config';

// Per-pack key namespace so different packs opened in the same browser
// don't mix attempt histories. Exported so the useStorage snapshot
// functions (which need the raw key for change-detection) can stay in
// sync.
export const KEY_PREFIX = `quizmill.${APP_CONFIG.packId}.`;
export const SESSIONS_KEY = `${KEY_PREFIX}sessions.v1`;
export const ATTEMPTS_KEY = `${KEY_PREFIX}attempts.v1`;
const ACHIEVEMENTS_KEY = `${KEY_PREFIX}achievements.v1`;
const VOTES_KEY = `${KEY_PREFIX}votes.v1`;
const NOTES_KEY = `${KEY_PREFIX}notes.v1`;
const EVENTS_KEY = `${KEY_PREFIX}events.v1`;
const PREFS_KEY = `${KEY_PREFIX}prefs.v1`;
const SCRATCHPAD_KEY = `${KEY_PREFIX}scratchpad.v1`;

export type VoteDir = 'up' | 'down';

export interface QuestionVote {
  questionId: string;
  vote: VoteDir;
  /** Optional reason — only ever set for downvotes. */
  comment?: string;
  votedAt: number; // unix ms
}

/**
 * A free-text note the learner attached to a question — "review this
 * later", "I want to go deeper on X". Unlike a downvote comment (feedback
 * about question *quality*), a note is about the learner's own study plan,
 * and it feeds the "generate more questions from my notes" workflow.
 */
export interface QuestionNote {
  questionId: string;
  text: string;
  updatedAt: number; // unix ms — last edit, used for last-write-wins merge
}

export interface EarnedAchievement {
  /** Opaque achievement key — the engine doesn't interpret it. */
  id: string;
  earnedAt: number; // unix ms
}

/**
 * Name of the window event that tells mounted React hooks (useStorage.ts)
 * to re-read storage. Writers outside the hooks — the sync engine after a
 * pull, the paper marker — dispatch it too. Not a storage key.
 */
export const STORAGE_EVENT = 'quizmill:storage';

function browser(): boolean {
  return typeof window !== 'undefined';
}

// ---- mutation bus ----
//
// The cloud-sync layer (src/lib/sync.ts) subscribes here to mirror local
// writes up to the configured backend. With no subscribers this is inert,
// so the pure-local app behaves exactly the same without sync configured.

export type Mutation =
  | { table: 'sessions'; row: Session }
  | { table: 'attempts'; row: Attempt }
  | { table: 'achievements'; row: EarnedAchievement }
  | { table: 'votes'; row: QuestionVote }
  | { table: 'votes'; op: 'delete'; questionId: string }
  | { table: 'notes'; row: QuestionNote }
  | { table: 'notes'; op: 'delete'; questionId: string }
  | { table: 'events'; row: AppEvent }
  | { table: 'clear-all' }
  | { table: 'clear-sessions'; op: 'delete'; sessionIds: string[] };

const mutationListeners = new Set<(m: Mutation) => void>();

/** Subscribe to local mutations. Returns an unsubscribe fn. */
export function onMutation(fn: (m: Mutation) => void): () => void {
  mutationListeners.add(fn);
  return () => mutationListeners.delete(fn);
}

function notify(m: Mutation): void {
  for (const fn of mutationListeners) {
    try {
      fn(m);
    } catch {
      // a faulty listener must never break a local write
    }
  }
}

function readJson<T>(key: string, fallback: T): T {
  if (!browser()) return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  if (!browser()) return;
  window.localStorage.setItem(key, JSON.stringify(value));
}

/**
 * Replace (or append) the row for `questionId` in a one-row-per-question
 * table, or remove it when `entry` is null, then save and announce
 * `change`. Removing a row that isn't there writes and announces nothing.
 */
function putQuestionRow<T extends { questionId: string }>(
  rows: T[],
  save: (rows: T[]) => void,
  questionId: string,
  entry: T | null,
  change: Mutation,
): void {
  const idx = rows.findIndex((r) => r.questionId === questionId);
  if (entry === null) {
    if (idx < 0) return;
    rows.splice(idx, 1);
  } else if (idx >= 0) {
    rows[idx] = entry;
  } else {
    rows.push(entry);
  }
  save(rows);
  notify(change);
}

// ---- prefs (local-only UI preferences; deliberately not synced) ----

export interface PackPrefs {
  /** Active level-band filter (a manifest level key); absent = "All". */
  level?: string;
  /** The last adaptive level nudge the user dismissed, as "from>to", so the
   *  same suggestion doesn't keep re-appearing. */
  dismissedNudge?: string;
  /** Home's "could you pass today?" card was closed with "not interested"
   *  for this pack; the check stays a tile in the rail. */
  checkPromptDismissed?: boolean;
  /** LEGACY: where the Drive switch lived before it became an app-level
   *  device pref (src/lib/drive.ts). Read once there, promoted, removed. */
  driveMode?: boolean;
}

export function loadPrefs(): PackPrefs {
  return readJson<PackPrefs>(PREFS_KEY, {});
}

/** Set one pref, or drop it for a falsy value so an "off" pref leaves no key. */
function patchPrefs<K extends keyof PackPrefs>(key: K, value: PackPrefs[K] | null): void {
  const prefs = loadPrefs();
  if (value) prefs[key] = value;
  else delete prefs[key];
  writeJson(PREFS_KEY, prefs);
}

/** The saved level-band filter, or null for "All". Raw: screens read it
 *  through `loadPackLevelFilter` (`src/pack/runner.ts`), which drops a level
 *  the active pack doesn't have. */
export function loadLevelFilter(): string | null {
  return loadPrefs().level ?? null;
}

export function saveLevelFilter(level: string | null): void {
  patchPrefs('level', level);
}

/** The level-nudge suggestion the user last dismissed ("from>to"), or null. */
export function loadDismissedNudge(): string | null {
  return loadPrefs().dismissedNudge ?? null;
}

export function saveDismissedNudge(key: string | null): void {
  patchPrefs('dismissedNudge', key);
}

/** Whether Home's readiness-check prompt was closed for this pack. */
export function loadCheckPromptDismissed(): boolean {
  return loadPrefs().checkPromptDismissed === true;
}

export function saveCheckPromptDismissed(dismissed: boolean): void {
  patchPrefs('checkPromptDismissed', dismissed || null);
}

/** The old per-pack Drive switch, if this pack's prefs still carry it. */
export function loadLegacyDriveMode(): boolean | undefined {
  return loadPrefs().driveMode === true ? true : undefined;
}

export function forgetLegacyDriveMode(): void {
  patchPrefs('driveMode', null);
}

// ---- scratchpad (local-only working notes; deliberately not synced) ----

export type ScratchpadMode = 'write' | 'draw';

/**
 * One freehand stroke. Points are normalised to 0..1 of the canvas box, so a
 * drawing redraws correctly whatever width the panel happens to be on replay
 * (and stays tiny in storage — vectors, not a base64 image).
 */
export interface ScratchStroke {
  color: string;
  points: { x: number; y: number }[];
}

/** Default pen colour (ink-800). Shared with the Draw palette in the UI. */
export const DEFAULT_PEN_COLOR = '#1c2029';

export interface Scratchpad {
  /** Typed notes — the Write tab. */
  text: string;
  /** Freehand strokes — the Draw tab. */
  strokes: ScratchStroke[];
  /** Which tab is showing. */
  mode: ScratchpadMode;
  /** Selected pen colour for the Draw tab. */
  color: string;
  /** Whether the panel is expanded; remembered so it stays as the user left it. */
  open: boolean;
}

export const EMPTY_SCRATCHPAD: Scratchpad = {
  text: '',
  strokes: [],
  mode: 'write',
  color: DEFAULT_PEN_COLOR,
  open: false,
};

function isPoint(p: unknown): boolean {
  if (!p || typeof p !== 'object') return false;
  const pt = p as Record<string, unknown>;
  return typeof pt.x === 'number' && typeof pt.y === 'number';
}

function isStroke(s: unknown): s is ScratchStroke {
  if (!s || typeof s !== 'object') return false;
  const stroke = s as Record<string, unknown>;
  return (
    typeof stroke.color === 'string' &&
    Array.isArray(stroke.points) &&
    stroke.points.every(isPoint)
  );
}

/**
 * Coerce whatever is in storage into a valid Scratchpad. Tolerates the
 * pre-draw shape (`{ text, open }`, no strokes/mode/colour) and any partial
 * or junk data (including malformed strokes/points), so pads saved by older
 * builds keep working and a corrupted entry can't crash a redraw.
 */
export function normalizeScratchpad(raw: unknown): Scratchpad {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_SCRATCHPAD };
  const r = raw as Record<string, unknown>;
  return {
    text: typeof r.text === 'string' ? r.text : '',
    strokes: Array.isArray(r.strokes) ? r.strokes.filter(isStroke) : [],
    mode: r.mode === 'draw' ? 'draw' : 'write',
    color: typeof r.color === 'string' ? r.color : DEFAULT_PEN_COLOR,
    open: r.open === true,
  };
}

export function loadScratchpad(): Scratchpad {
  return normalizeScratchpad(readJson<unknown>(SCRATCHPAD_KEY, null));
}

export function saveScratchpad(value: Scratchpad): void {
  writeJson(SCRATCHPAD_KEY, value);
}

// ---- sessions ----

export function loadSessions(): Session[] {
  return readJson<Session[]>(SESSIONS_KEY, []);
}

export function saveSession(session: Session): void {
  const all = loadSessions();
  const i = all.findIndex((s) => s.id === session.id);
  if (i >= 0) all[i] = session;
  else all.push(session);
  writeJson(SESSIONS_KEY, all);
  notify({ table: 'sessions', row: session });
}

// ---- attempts ----

export function loadAttempts(): Attempt[] {
  return readJson<Attempt[]>(ATTEMPTS_KEY, []);
}

export function saveAttempt(attempt: Attempt): void {
  const all = loadAttempts();
  all.push(attempt);
  writeJson(ATTEMPTS_KEY, all);
  notify({ table: 'attempts', row: attempt });
}

/**
 * Patch an already-written attempt in place (e.g. stamp feedbackSeconds
 * once the learner leaves the explanation) and re-emit it so the sync
 * layer upserts the fuller row. A no-op for an unknown id — the round may
 * have been cleared underneath us.
 */
export function amendAttempt(id: string, patch: Partial<Attempt>): void {
  const all = loadAttempts();
  const idx = all.findIndex((a) => a.id === id);
  if (idx < 0) return;
  const amended = { ...all[idx], ...patch, id };
  all[idx] = amended;
  writeJson(ATTEMPTS_KEY, all);
  notify({ table: 'attempts', row: amended });
}

// ---- achievements ----

export function loadAchievements(): EarnedAchievement[] {
  return readJson<EarnedAchievement[]>(ACHIEVEMENTS_KEY, []);
}

export function saveAchievements(earned: EarnedAchievement[]): void {
  writeJson(ACHIEVEMENTS_KEY, earned);
}

/**
 * Idempotently append new earned achievements. Anything already recorded
 * is left alone (so the original earnedAt is preserved). Returns the
 * actually-new entries that were appended.
 */
export function recordEarnedAchievements(
  ids: readonly string[],
  now: number = Date.now(),
): EarnedAchievement[] {
  const existing = loadAchievements();
  const have = new Set(existing.map((e) => e.id));
  const added: EarnedAchievement[] = [];
  for (const id of ids) {
    if (have.has(id)) continue;
    have.add(id); // guard against duplicates within the input list
    added.push({ id, earnedAt: now });
  }
  if (added.length > 0) {
    saveAchievements([...existing, ...added]);
    for (const a of added) notify({ table: 'achievements', row: a });
  }
  return added;
}

// ---- question votes ----

export function loadVotes(): QuestionVote[] {
  return readJson<QuestionVote[]>(VOTES_KEY, []);
}

export function saveVotes(votes: QuestionVote[]): void {
  writeJson(VOTES_KEY, votes);
}

/**
 * Upsert a vote. If the user has already voted on this question, the
 * existing entry is replaced (so they can change their mind, or add a
 * comment to a downvote later). Pass `vote: null` to clear.
 */
export function recordVote(
  questionId: string,
  vote: VoteDir | null,
  comment?: string,
  now: number = Date.now(),
): void {
  if (vote === null) {
    return putQuestionRow(loadVotes(), saveVotes, questionId, null, {
      table: 'votes',
      op: 'delete',
      questionId,
    });
  }
  const entry: QuestionVote = {
    questionId,
    vote,
    votedAt: now,
    ...(vote === 'down' && comment ? { comment } : {}),
  };
  putQuestionRow(loadVotes(), saveVotes, questionId, entry, { table: 'votes', row: entry });
}

// ---- question notes ----

export function loadNotes(): QuestionNote[] {
  return readJson<QuestionNote[]>(NOTES_KEY, []);
}

export function saveNotes(notes: QuestionNote[]): void {
  writeJson(NOTES_KEY, notes);
}

/**
 * Ceiling on note text. The sync wire protocol rejects rows near 32 KB
 * (see docs/sync-protocol.md); an unclamped paste would become a poison
 * op that can never sync. 4000 chars stays comfortably under the limit
 * even when every char JSON-escapes to several bytes.
 */
export const MAX_NOTE_TEXT_LENGTH = 4000;

/**
 * Upsert the note on a question (one note per question — editing replaces
 * it and refreshes `updatedAt`). Pass empty/whitespace text (or null) to
 * delete the note. Text is clamped to MAX_NOTE_TEXT_LENGTH.
 */
export function recordNote(
  questionId: string,
  text: string | null,
  now: number = Date.now(),
): void {
  const trimmed = (text?.trim() ?? '').slice(0, MAX_NOTE_TEXT_LENGTH);
  if (trimmed === '') {
    return putQuestionRow(loadNotes(), saveNotes, questionId, null, {
      table: 'notes',
      op: 'delete',
      questionId,
    });
  }
  const entry: QuestionNote = { questionId, text: trimmed, updatedAt: now };
  putQuestionRow(loadNotes(), saveNotes, questionId, entry, { table: 'notes', row: entry });
}

export function getNote(questionId: string): QuestionNote | undefined {
  return loadNotes().find((n) => n.questionId === questionId);
}

// ---- app events ----

/**
 * Local cap on stored events. The cloud mirror keeps everything it has
 * received; locally only the newest window is retained so localStorage
 * stays bounded — events are analytics, never app state.
 */
export const MAX_STORED_EVENTS = 500;

export function loadEvents(): AppEvent[] {
  return readJson<AppEvent[]>(EVENTS_KEY, []);
}

export function saveEvents(events: AppEvent[]): void {
  writeJson(EVENTS_KEY, events.slice(-MAX_STORED_EVENTS));
}

/**
 * Record one app event (see AppEventType — a closed list). Inert outside
 * the browser. Returns the stored event, or null when not in a browser.
 */
export function recordEvent(
  type: AppEventType,
  data?: AppEvent['data'],
  now: number = Date.now(),
): AppEvent | null {
  if (!browser()) return null;
  const entry: AppEvent = {
    id: crypto.randomUUID(),
    type,
    at: now,
    ...(data && Object.keys(data).length > 0 ? { data } : {}),
  };
  saveEvents([...loadEvents(), entry]);
  notify({ table: 'events', row: entry });
  return entry;
}

// ---- bulk ops ----

/**
 * Wipe the stores this module owns for the active pack — the six synced
 * tables (sessions, attempts, achievements, votes, notes, events) plus the
 * device-local prefs and scratchpad. Other `KEY_PREFIX` stores kept by
 * other modules (paper sheets and ink, for instance) are NOT touched.
 * Use with care.
 */
export function clearAll(): void {
  if (!browser()) return;
  for (const key of [
    SESSIONS_KEY,
    ATTEMPTS_KEY,
    ACHIEVEMENTS_KEY,
    VOTES_KEY,
    NOTES_KEY,
    EVENTS_KEY,
    PREFS_KEY,
    SCRATCHPAD_KEY,
  ]) {
    window.localStorage.removeItem(key);
  }
  notify({ table: 'clear-all' });
}

/**
 * Wipe just the sessions started since the given epoch milliseconds (and the
 * attempts that belong to those sessions). Used by the "reset today" control.
 */
export function clearSince(epochMs: number): { sessionsRemoved: number; attemptsRemoved: number } {
  if (!browser()) return { sessionsRemoved: 0, attemptsRemoved: 0 };

  const sessions = loadSessions();
  const keepSessions = sessions.filter((s) => s.startedAt < epochMs);
  const removedSessionIds = new Set(
    sessions.filter((s) => s.startedAt >= epochMs).map((s) => s.id),
  );

  const attempts = loadAttempts();
  const keepAttempts = attempts.filter((a) => !removedSessionIds.has(a.sessionId));

  writeJson(SESSIONS_KEY, keepSessions);
  writeJson(ATTEMPTS_KEY, keepAttempts);

  if (removedSessionIds.size > 0) {
    notify({
      table: 'clear-sessions',
      op: 'delete',
      sessionIds: [...removedSessionIds],
    });
  }

  return {
    sessionsRemoved: sessions.length - keepSessions.length,
    attemptsRemoved: attempts.length - keepAttempts.length,
  };
}

/**
 * Merge a batch of rows pulled from the cloud into local storage WITHOUT
 * emitting mutations (which would feed straight back into the sync queue).
 * Last-write-wins per row, decided by the natural timestamp on each shape.
 * Used by src/lib/sync.ts on sign-in / pull. Returns true if anything
 * actually changed locally.
 */
export function mergeRemote(remote: {
  sessions?: Session[];
  attempts?: Attempt[];
  achievements?: EarnedAchievement[];
  votes?: QuestionVote[];
  notes?: QuestionNote[];
  events?: AppEvent[];
}): boolean {
  if (!browser()) return false;
  let changed = false;

  // One rule per table: a remote row is taken when it is new, or when
  // `supersedes(remote, local)` says so. Immutable tables never replace.
  const merge = <T>(
    rows: T[] | undefined,
    load: () => T[],
    save: (rows: T[]) => void,
    keyOf: (row: T) => string,
    supersedes: (remote: T, local: T) => boolean,
  ): void => {
    if (!rows?.length) return;
    const byKey = new Map(load().map((row) => [keyOf(row), row]));
    let tableChanged = false;
    for (const r of rows) {
      const local = byKey.get(keyOf(r));
      if (!local || supersedes(r, local)) {
        byKey.set(keyOf(r), r);
        tableChanged = true;
      }
    }
    if (tableChanged) {
      save([...byKey.values()]);
      changed = true;
    }
  };
  const never = () => false;

  // A session is updated in place (endedAt, counts); prefer the row that
  // progressed furthest in time.
  const progress = (s: Session) => s.endedAt ?? s.startedAt;
  merge(
    remote.sessions,
    loadSessions,
    (rows) => writeJson(SESSIONS_KEY, rows),
    (s) => s.id,
    (r, local) => progress(r) > progress(local),
  );
  // Attempts are immutable once written.
  merge(remote.attempts, loadAttempts, (rows) => writeJson(ATTEMPTS_KEY, rows), (a) => a.id, never);
  // Keep the earliest unlock time.
  merge(
    remote.achievements,
    loadAchievements,
    saveAchievements,
    (a) => a.id,
    (r, local) => r.earnedAt < local.earnedAt,
  );
  merge(remote.votes, loadVotes, saveVotes, (v) => v.questionId, (r, local) => r.votedAt >= local.votedAt);
  merge(
    remote.notes,
    loadNotes,
    saveNotes,
    (n) => n.questionId,
    (r, local) => r.updatedAt >= local.updatedAt,
  );
  // Events are immutable too; keep chronological order so the local cap
  // drops the OLDEST.
  merge(
    remote.events,
    loadEvents,
    (rows) => saveEvents(rows.sort((a, b) => a.at - b.at)),
    (e) => e.id,
    never,
  );

  return changed;
}

/** Return start-of-day epoch for the local timezone today. */
export function startOfTodayEpoch(now = new Date()): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
