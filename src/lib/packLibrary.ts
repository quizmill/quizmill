/**
 * The pack library — insert, eject, and swap learning packs at runtime,
 * so one installed app can play many packs (one active at a time).
 *
 * Inserted packs live in IndexedDB (src/lib/packStore.ts) with a small
 * metadata index in localStorage (`LIBRARY_INDEX_KEY`) so listing stays
 * synchronous and doesn't parse every question bank. Activation writes a
 * POINTER (`ACTIVE_PACK_ID_KEY`) and mirrors that one pack into
 * localStorage (`insertedPackKey(id)`): the inline bootstrap in layout.tsx
 * and `src/pack/runtime.ts` resolve the pointer to the mirror synchronously
 * before the engine bundle evaluates, and a reload rebinds the whole app
 * to it. Only the pack the boot reads is mirrored (the active one, or the
 * built-in pack's unlocked edition below — `bootPackId`) — localStorage is
 * ~5 MB per origin, shared with all progress, and two or three packs
 * filled it.
 * Without IndexedDB (some private modes) packs fall back to living in
 * localStorage, as they all did before; `migrateInsertedPacks` moves
 * those over once it is there.
 *
 * Progress is untouched by all of this: every store is already namespaced
 * `quizmill.<packId>.*`, so each pack's sessions/attempts/stickers wait
 * under its own keys while another pack is active, and ejecting a pack
 * deliberately KEEPS them — re-insert the pack and the progress is back.
 *
 * ONE pack may share its id with the pack compiled into the deployment:
 * the UNLOCKED EDITION of the built-in pack — the fuller bank a licence
 * key fetched for the sample this app was built from (same id, same
 * question ids, more of them). It is stored like any inserted pack, but
 * only the licence-key path may put it there (`insertPack`'s `unlocked`),
 * and the boot path renders it in place of the build-time content
 * whenever no other pack is pointed at — so a new deploy of the app never
 * hides it, and progress never moves because the id never changes.
 * Ejecting it returns the app to the built-in edition.
 *
 * Every mutation dispatches `PACK_LIBRARY_EVENT` on window so mounted UI
 * can re-read.
 */
import { validatePack } from '../../tools/pack/schema';
import { dropPackAssets } from '@/lib/packAssets';
import {
  deleteStoredPack,
  isQuotaError,
  packStoreAvailable,
  readStoredPack,
  storageErrorMessage,
  writeStoredPack,
} from '@/lib/packStore';
import type { ActivePack } from '@/pack/runtime';
import {
  ACTIVE_PACK_ID_KEY,
  HANDOFF_PACK_KEY,
  LIBRARY_INDEX_KEY,
  PACK_LIBRARY_LOCK,
  PENDING_DELETE_KEY,
  insertedPackKey,
} from './packKeys';

export const PACK_LIBRARY_EVENT = 'quizmill:packlibrary';

/** Listing metadata for one inserted pack — everything the shelf UI needs
 *  without parsing the full question bank. */
export interface PackLibraryEntry {
  id: string;
  title: string;
  description: string;
  themeColor: string;
  questionCount: number;
  categoryCount: number;
  /** Unix ms of the (latest) insert. */
  insertedAt: number;
  /** Where the pack came from — a URL or file name, purely informational. */
  origin?: string;
  /** The pack revision this content is: a bundle's `packVersion`, or —
   *  for a pack fetched with a licence key — the ETag the unlock endpoint
   *  served it under, which is what a later `If-None-Match` compares
   *  (src/lib/packUpdates.ts). Absent for packs inserted as plain files. */
  packVersion?: string;
  /** The unlock endpoint base a licence-key pack was fetched from, so the
   *  daily update check asks the same place. Absent for other inserts. */
  unlockUrl?: string;
  /** Set when the pack was (re-)inserted while IndexedDB was out: the
   *  localStorage copy is the newer one, whatever IndexedDB still holds,
   *  until `migrateInsertedPacks` moves it over. */
  localOnly?: true;
}

export type InsertResult =
  | { ok: true; entry: PackLibraryEntry }
  | { ok: false; errors: string[]; reason?: 'ejected' | 'cancelled' };

function browser(): boolean {
  return typeof window !== 'undefined';
}

function emit(): void {
  window.dispatchEvent(new Event(PACK_LIBRARY_EVENT));
}

// Library mutations run one at a time: each spans several awaits (IndexedDB)
// and reads state another one changes — an update must not land after an
// eject, a migration must not drop a mirror an activation just wrote. Both
// stores are shared by every tab of the app, so each mutation also holds an
// origin-wide Web Lock; where the browser has none (pre-15.4 Safari) only
// this tab's mutations are ordered, and the re-reads after each await below
// (the pointer, shelf membership) are what's left between tabs.
let queue: Promise<unknown> = Promise.resolve();

function serial<T>(op: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  const locked = locks ? () => locks.request(PACK_LIBRARY_LOCK, op) : op;
  const run = queue.then(locked, locked);
  queue = run.catch(() => undefined);
  return run;
}

function entryFor(id: string): PackLibraryEntry | undefined {
  return readIndex().find((e) => e.id === id);
}

function readIndex(): PackLibraryEntry[] {
  try {
    const raw = window.localStorage.getItem(LIBRARY_INDEX_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e): e is PackLibraryEntry =>
        typeof e === 'object' && e !== null &&
        typeof (e as PackLibraryEntry).id === 'string' &&
        typeof (e as PackLibraryEntry).title === 'string',
    );
  } catch {
    return [];
  }
}

function writeIndex(entries: PackLibraryEntry[]): void {
  window.localStorage.setItem(LIBRARY_INDEX_KEY, JSON.stringify(entries));
}

function readPendingDeletes(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(PENDING_DELETE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function writePendingDeletes(ids: string[]): void {
  if (ids.length > 0) window.localStorage.setItem(PENDING_DELETE_KEY, JSON.stringify(ids));
  else window.localStorage.removeItem(PENDING_DELETE_KEY);
}

/** All inserted packs, newest first. */
export function listInsertedPacks(): PackLibraryEntry[] {
  if (!browser()) return [];
  return readIndex().sort((a, b) => b.insertedAt - a.insertedAt);
}

/** Whether a pack is on the shelf — the index, read synchronously. */
export function hasInsertedPack(id: string): boolean {
  return browser() && readIndex().some((e) => e.id === id);
}

/** The localStorage copy of a pack (the active mirror, or a pack kept
 *  there by an older build or a device without IndexedDB). */
function readLocalPack(id: string): ActivePack | null {
  try {
    const raw = window.localStorage.getItem(insertedPackKey(id));
    if (!raw) return null;
    const pack = JSON.parse(raw) as ActivePack;
    return pack && typeof pack === 'object' && pack.manifest ? pack : null;
  } catch {
    return null;
  }
}

/** The full content of one inserted pack, or null when absent/corrupt or
 *  off the shelf (an eject IndexedDB refused can leave a record behind). */
export async function getInsertedPack(id: string): Promise<ActivePack | null> {
  if (!browser()) return null;
  const entry = entryFor(id);
  if (!entry) return null;
  const newer = entry.localOnly ? readLocalPack(id) : null;
  return newer ?? (await readStoredPack(id)) ?? readLocalPack(id);
}

/**
 * Move packs that live in localStorage (inserted by an older build, or
 * while IndexedDB was out) into IndexedDB and free their localStorage
 * copy — all but the active pack's, which the synchronous boot reads.
 * Idempotent and safe to call on every load; does nothing where IndexedDB
 * is unavailable. A pack is only ever removed from localStorage once
 * IndexedDB holds it.
 */
export function migrateInsertedPacks(buildPackId?: string): Promise<void> {
  return serial(async () => {
    await migrate(buildPackId);
    await restoreBootCopy(buildPackId);
  });
}

/**
 * Put back the localStorage copy of the pack the boot reads when it has
 * gone missing while IndexedDB still holds the pack (an eject that had no
 * room to hand the boot back to the unlocked edition, storage cleared in
 * part). Best effort, on app open: the next load then shows it again.
 */
async function restoreBootCopy(buildPackId: string | undefined): Promise<void> {
  if (!browser()) return;
  try {
    const ls = window.localStorage;
    const id = bootPackId(buildPackId);
    if (id === null || !hasInsertedPack(id) || ls.getItem(insertedPackKey(id)) !== null) return;
    const pack = await readStoredPack(id);
    if (pack && bootPackId(buildPackId) === id && hasInsertedPack(id)) {
      ls.setItem(insertedPackKey(id), JSON.stringify(pack));
    }
  } catch {
    // no room, or no IndexedDB: the built-in pack shows, as it did
  }
}

/**
 * The library pack whose localStorage copy the boot reads (layout.tsx
 * bootstrap, src/pack/runtime.ts): the pack the pointer names, or — when
 * the pointer names nothing, the build's own id, or a pack that has left
 * the shelf (the boot finds no copy for it and falls through) — the
 * built-in pack's unlocked edition. `buildPackId` is the pack compiled into
 * the deployment; without it only the pointer counts. `index` lets an
 * insert ask about the shelf as it is about to be.
 */
function bootPackId(buildPackId: string | undefined, index = readIndex()): string | null {
  const pointer = getActivePackPointer();
  if (pointer !== null && pointer !== buildPackId && index.some((e) => e.id === pointer)) return pointer;
  return buildPackId !== undefined && index.some((e) => e.id === buildPackId && e.unlockUrl)
    ? buildPackId
    : pointer;
}

async function migrate(buildPackId?: string): Promise<void> {
  if (!browser() || !(await packStoreAvailable())) return;
  for (const { id, localOnly } of readIndex()) {
    const local = readLocalPack(id);
    if (!local) continue;
    try {
      if (localOnly || !(await readStoredPack(id))) await writeStoredPack(id, local);
      if (localOnly) {
        writeIndex(readIndex().map((e) => (e.id === id ? withoutLocalOnly(e) : e)));
      }
      // Read the pointer now, not before the awaits: another tab may have
      // made this pack active meanwhile, and the boot needs its copy.
      if (id !== bootPackId(buildPackId)) window.localStorage.removeItem(insertedPackKey(id));
    } catch {
      // IndexedDB refused it — the localStorage copy stays, nothing lost
    }
  }
  // Records of ejected packs IndexedDB wouldn't delete at the time.
  const pending = readPendingDeletes();
  if (pending.length === 0) return;
  const left: string[] = [];
  for (const id of pending) {
    if (hasInsertedPack(id)) continue; // inserted again since
    try {
      await deleteStoredPack(id);
    } catch {
      left.push(id);
    }
  }
  try {
    writePendingDeletes(left);
  } catch {
    // tried again next time
  }
}

function withoutLocalOnly(entry: PackLibraryEntry): PackLibraryEntry {
  const { localOnly: _, ...rest } = entry;
  return rest;
}

/** The inserted-pack id the app is pointed at, or null (build-time pack). */
export function getActivePackPointer(): string | null {
  if (!browser()) return null;
  try {
    return window.localStorage.getItem(ACTIVE_PACK_ID_KEY);
  } catch {
    return null;
  }
}

/**
 * The shelf entry of a pack that arrived through a licence key (the entry
 * records the endpoint that served it), or null — absent, or held as a
 * plain file. For the built-in pack's id this is its unlocked edition.
 */
export function unlockedEntry(id: string): PackLibraryEntry | null {
  if (!browser()) return null;
  return readIndex().find((e) => e.id === id && Boolean(e.unlockUrl)) ?? null;
}

/**
 * Whether the boot path renders this library pack (layout.tsx bootstrap,
 * src/pack/runtime.ts): the pointer names it, or it is the built-in
 * pack's unlocked edition and the pointer names it or nothing that is
 * there. A pointer at the built-in pack's id never counts on its own: a
 * pack stored under that id without a licence key is not rendered.
 */
export function isActiveLibraryPack(id: string, buildPackId: string): boolean {
  if (!browser()) return false;
  const pointer = getActivePackPointer();
  if (id !== buildPackId) return pointer === id;
  if (unlockedEntry(id) === null) return false;
  return (
    pointer === null ||
    pointer === id ||
    window.localStorage.getItem(insertedPackKey(pointer)) === null
  );
}

/**
 * The images a bundle carries inline (`quizmill bundle`), kept only when
 * they are what they claim: a plain relative image path mapped to a
 * `data:image/…` URL. Anything else (a script URL, a remote URL, a path
 * that climbs out of assets/) is dropped rather than stored — the map
 * ends up in <img src>, so it gets the same scrutiny as assetsBase.
 * Undefined when nothing survives, so the stored pack has no `assets`
 * key at all.
 */
function embeddedAssets(raw: unknown): Record<string, string> | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const kept: Record<string, string> = {};
  for (const [rel, src] of Object.entries(raw as Record<string, unknown>)) {
    if (
      typeof src === 'string' &&
      /^data:image\/[a-z0-9.+-]+;base64,/i.test(src) &&
      /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(rel) &&
      !rel.includes('..')
    ) {
      kept[rel] = src;
    }
  }
  return Object.keys(kept).length > 0 ? kept : undefined;
}

/**
 * Validate and store a pack in the library. `raw` is the ActivePack shape
 * (`{ manifest, questions, scenarios?, concepts? }`) parsed from user
 * input — full schema + cross-file validation runs before anything is
 * stored. Re-inserting an existing id replaces its content (pack update);
 * progress is unaffected either way. `buildPackId` (the pack compiled into
 * this deployment) is refused — that one is built in, not inserted —
 * unless `unlocked` says a licence key fetched it: then it is stored as
 * the built-in pack's unlocked edition (see the module note). A plain
 * file or URL never gets that pass: a stray file carrying the app's own
 * id would silently replace what the app shows, outlive every deploy and
 * never update, with no key to say where it came from.
 * `packVersion` overrides the version the bundle envelope carries (the
 * unlock path passes the endpoint's ETag); `unlockUrl` is kept only when
 * given, so a later file insert of the same pack simply forgets it.
 * `onlyIfOnShelf` makes it an update that is dropped (`reason: 'ejected'`)
 * when the pack has left the shelf by the time it would be written;
 * `signal` abandons the insert (`reason: 'cancelled'`) if it fires before
 * anything is written.
 */
export async function insertPack(
  raw: unknown,
  opts: {
    origin?: string;
    buildPackId: string;
    packVersion?: string;
    unlockUrl?: string;
    /** Fetched with a licence key (src/lib/unlock.ts, packUpdates.ts). */
    unlocked?: boolean;
    onlyIfOnShelf?: boolean;
    signal?: AbortSignal;
  },
): Promise<InsertResult> {
  if (!browser()) return { ok: false, errors: ['not in a browser'] };
  const candidate = (typeof raw === 'object' ? raw : null) as Partial<ActivePack> | null;
  if (!candidate?.manifest || !candidate.questions) {
    return { ok: false, errors: ['not a pack: expected a JSON object with "manifest" and "questions"'] };
  }
  const result = validatePack({
    manifest: candidate.manifest,
    questions: candidate.questions,
    scenarios: candidate.scenarios,
    concepts: candidate.concepts,
  });
  if (!result.ok) return { ok: false, errors: result.errors };

  const manifest = candidate.manifest as ActivePack['manifest'];
  if (manifest.id === opts.buildPackId && !(opts.unlocked && opts.unlockUrl)) {
    return {
      ok: false,
      errors: [
        `"${manifest.id}" is the pack built into this app — it's always on the shelf. A fuller edition of it comes in with a licence key, not as a file.`,
      ],
    };
  }

  // Keep the recorded assets location so the pack's images resolve after
  // activation — but only a plain http(s) URL (never javascript:/data:).
  const assetsBase =
    typeof candidate.assetsBase === 'string' && /^https?:\/\//i.test(candidate.assetsBase)
      ? candidate.assetsBase.replace(/\/+$/, '')
      : undefined;
  const assets = embeddedAssets(candidate.assets);
  const pack: ActivePack = {
    manifest,
    questions: candidate.questions as ActivePack['questions'],
    scenarios: candidate.scenarios as ActivePack['scenarios'],
    concepts: candidate.concepts as ActivePack['concepts'],
    ...(assetsBase ? { assetsBase } : {}),
    ...(assets ? { assets } : {}),
  };
  // The bundle envelope's own revision (tools/pack/bundle.ts) unless the
  // caller knows better; never an empty string.
  const envelopeVersion = (candidate as { packVersion?: unknown }).packVersion;
  const packVersion =
    opts.packVersion || (typeof envelopeVersion === 'string' && envelopeVersion ? envelopeVersion : undefined);
  const entry: PackLibraryEntry = {
    id: manifest.id,
    title: manifest.title,
    description: manifest.description,
    themeColor: manifest.themeColor,
    questionCount: pack.questions.length,
    categoryCount: manifest.categories.length,
    insertedAt: Date.now(),
    origin: opts.origin,
    ...(packVersion ? { packVersion } : {}),
    ...(opts.unlockUrl ? { unlockUrl: opts.unlockUrl } : {}),
  };
  // `storePack` reports its own failures; what is caught here is the lock
  // request itself being refused (storage access denied), before it ran.
  const stored = await serial(() => storePack(entry, pack, opts)).catch(
    (e: unknown): InsertResult => ({ ok: false, errors: [storageErrorMessage(e)] }),
  );
  if (!stored.ok) return stored;
  // Ask the browser not to evict a pack unlocked with a licence key under
  // storage pressure — best effort, the answer doesn't change anything here.
  if (opts.unlockUrl && typeof navigator !== 'undefined') {
    void navigator.storage?.persist?.().catch(() => false);
  }
  emit();
  return { ok: true, entry };
}

/** The write half of `insertPack`, run under `serial`. All or nothing: a
 *  write that fails puts every copy back as it was, so a failed update
 *  leaves the previous content whole (and a retry compares against it). */
async function storePack(
  entry: PackLibraryEntry,
  pack: ActivePack,
  opts: { buildPackId: string; onlyIfOnShelf?: boolean; signal?: AbortSignal },
): Promise<{ ok: true } | { ok: false; errors: string[]; reason?: 'ejected' | 'cancelled' }> {
  const key = insertedPackKey(entry.id);
  let ls: Storage | null = null;
  let inStore = false;
  let prevStored: ActivePack | null = null;
  let wroteStore = false;
  let prevLocal: string | null | undefined; // undefined: not read, nothing written
  try {
    // Merely touching localStorage throws where the browser blocks storage.
    ls = window.localStorage;
    // Free localStorage of packs an older build kept there before adding one.
    await migrate(opts.buildPackId);
    inStore = await packStoreAvailable();
    prevStored = inStore ? await readStoredPack(entry.id) : null;
    // Last checks before the first write — nothing awaits after them
    // until IndexedDB has the pack.
    if (opts.onlyIfOnShelf && !hasInsertedPack(entry.id)) {
      return { ok: false, errors: [`"${entry.id}" is no longer on the shelf`], reason: 'ejected' };
    }
    if (opts.signal?.aborted) return { ok: false, errors: ['cancelled'], reason: 'cancelled' };
    prevLocal = ls.getItem(key);
    if (inStore) {
      await writeStoredPack(entry.id, pack);
      wroteStore = true;
    }
    const index = [
      ...readIndex().filter((e) => e.id !== entry.id),
      inStore ? entry : { ...entry, localOnly: true as const },
    ];
    // The mirror of the pack the boot reads follows its update — and the
    // built-in pack's unlocked edition is that pack from the moment it is
    // on the shelf, if no other pack is pointed at. Without IndexedDB,
    // localStorage is the only home a pack has.
    if (!inStore || bootPackId(opts.buildPackId, index) === entry.id) {
      ls.setItem(key, JSON.stringify(pack));
    }
    writeIndex(index);
    // Back on the shelf: a deletion an earlier eject left pending must not
    // take this record. Best effort — the pack is in, and the migration
    // skips a pending id that is on the shelf anyway.
    try {
      const pending = readPendingDeletes();
      if (pending.includes(entry.id)) writePendingDeletes(pending.filter((p) => p !== entry.id));
    } catch {
      // left for the migration to skip
    }
    return { ok: true };
  } catch (e) {
    try {
      if (wroteStore) {
        if (prevStored) await writeStoredPack(entry.id, prevStored);
        else await deleteStoredPack(entry.id);
      }
    } catch {
      // the old record can't be put back; reads then see the new one
    }
    try {
      if (ls !== null) {
        if (prevLocal === null) ls.removeItem(key);
        else if (prevLocal !== undefined && ls.getItem(key) !== prevLocal) ls.setItem(key, prevLocal);
      }
    } catch {
      // it fitted a moment ago; nothing more to try
    }
    return { ok: false, errors: [storageErrorMessage(e)] };
  }
}

/**
 * Remove a pack from the library. Progress (sessions, attempts, stickers,
 * notes — everything under `quizmill.<id>.*`) is deliberately kept, so
 * re-inserting the pack later picks up exactly where the learner left off.
 * Ejecting the ACTIVE pack clears the pointer — the app falls back to the
 * build-time pack on next load. Returns whether the pointer named it (the
 * built-in pack's unlocked edition can be on screen with no pointer at
 * all — the shelf reloads for that case itself).
 */
export async function ejectPack(
  id: string,
  opts: { buildPackId?: string } = {},
): Promise<{ wasActive: boolean }> {
  if (!browser()) return { wasActive: false };
  return serial(() => removePack(id, opts.buildPackId));
}

async function removePack(id: string, buildPackId: string | undefined): Promise<{ wasActive: boolean }> {
  // Capture the pack before removal so its offline-cached images can be
  // dropped too (fire-and-forget).
  const pack = await getInsertedPack(id);
  if (pack) void dropPackAssets(pack);
  // Ejecting the active pack hands the boot back to the built-in pack — to
  // its unlocked edition when there is one, whose copy left localStorage
  // when this pack was opened. Read it now; it goes back below.
  const edition =
    buildPackId !== undefined && id !== buildPackId && getActivePackPointer() === id && unlockedEntry(buildPackId)
      ? await getInsertedPack(buildPackId).catch(() => null)
      : null;
  let dropped = true;
  try {
    await deleteStoredPack(id);
  } catch {
    dropped = false;
  }
  const ls = window.localStorage;
  ls.removeItem(insertedPackKey(id));
  writeIndex(readIndex().filter((e) => e.id !== id));
  // Read the pointer after the awaits: another tab may have switched away.
  const wasActive = getActivePackPointer() === id;
  if (wasActive) ls.removeItem(ACTIVE_PACK_ID_KEY);
  if (edition && buildPackId !== undefined && bootPackId(buildPackId) === buildPackId) {
    try {
      ls.setItem(insertedPackKey(buildPackId), JSON.stringify(edition));
    } catch {
      // no room: the built-in edition shows until the pack is opened from the shelf
    }
  }
  // IndexedDB refused: the pack has still left the shelf (reads go through
  // the index, so the record is never served) and the next migration
  // deletes it — if there is room to note it; that note is the last thing,
  // so a full localStorage can't stop the eject itself.
  if (!dropped) {
    try {
      writePendingDeletes([...readPendingDeletes().filter((p) => p !== id), id]);
    } catch {
      // the record lingers unserved until the pack is inserted again
    }
  }
  emit();
  return { wasActive };
}

export type ActivateResult = { ok: true } | { ok: false; error: string; cancelled?: true };

/**
 * Point the app at an inserted pack (or back at the build-time pack with
 * `null`): writes the pointer and moves the localStorage mirror the boot
 * reads from the previous pack to this one — the old copy goes FIRST, so
 * two big packs never have to fit side by side, and comes back if the new
 * one doesn't fit. The caller reloads the page so every module rebinds to
 * the new pack. Clears any external handoff blob (`HANDOFF_PACK_KEY`),
 * which would otherwise outrank the pointer — before the new copy, like
 * the previous mirror, and back if the switch fails. `signal` abandons the
 * switch (`cancelled: true`) if it fires before anything is written.
 * Never rejects: a storage failure comes back as `{ ok: false, error }`.
 * `buildPackId` names the pack compiled into the deployment, so the copy
 * of its unlocked edition moves like any other: out when another pack is
 * opened, back in when the app returns to the built-in pack.
 */
export async function activatePack(
  id: string | null,
  opts: { signal?: AbortSignal; buildPackId?: string } = {},
): Promise<ActivateResult> {
  if (!browser()) return { ok: false, error: 'not in a browser' };
  // Around the whole queued call, so a lock request the browser refuses
  // (storage access denied) is reported like any other storage failure.
  return serial(() => pointAt(id, opts.signal, opts.buildPackId)).catch(
    (e: unknown): ActivateResult => ({ ok: false, error: storageErrorMessage(e) }),
  );
}

async function pointAt(
  id: string | null,
  signal: AbortSignal | undefined,
  buildPackId: string | undefined,
): Promise<ActivateResult> {
  // First, so storage the browser blocks is reported as such, not as a
  // missing pack.
  const ls = window.localStorage;
  await migrate(buildPackId);
  let pack = id === null ? null : await getInsertedPack(id);
  if (id !== null && pack === null) return { ok: false, error: `"${id}" is not on this device` };
  // Back to the built-in pack: the boot then reads its unlocked edition,
  // if a licence key fetched one, so that is the copy to put in place.
  let target = id;
  if (id === null && buildPackId !== undefined && unlockedEntry(buildPackId)) {
    pack = await getInsertedPack(buildPackId);
    if (pack !== null) target = buildPackId;
  }

  const previous = bootPackId(buildPackId);
  // Only a copy IndexedDB also holds (and holds current) may go —
  // otherwise it is the pack.
  const prevKey =
    previous && previous !== target && !entryFor(previous)?.localOnly && (await readStoredPack(previous))
      ? insertedPackKey(previous)
      : null;
  // The last await is behind us: from here to the end nothing yields.
  if (signal?.aborted) return { ok: false, error: 'cancelled', cancelled: true };
  const prevRaw = prevKey === null ? null : ls.getItem(prevKey);
  const targetKey = target === null ? null : insertedPackKey(target);
  const targetRaw = targetKey === null ? null : ls.getItem(targetKey);
  const handoffRaw = ls.getItem(HANDOFF_PACK_KEY);
  try {
    if (prevKey !== null) ls.removeItem(prevKey);
    ls.removeItem(HANDOFF_PACK_KEY);
    if (targetKey !== null) ls.setItem(targetKey, JSON.stringify(pack));
    if (id !== null) ls.setItem(ACTIVE_PACK_ID_KEY, id);
    else ls.removeItem(ACTIVE_PACK_ID_KEY);
  } catch (e) {
    // Undo in reverse: the target's copy goes back to what it was (gone,
    // unless it was already there), which frees the room the previous
    // pack's copy needs to come back.
    try {
      if (targetKey !== null) {
        if (targetRaw === null) ls.removeItem(targetKey);
        else ls.setItem(targetKey, targetRaw);
      }
    } catch {
      // it fitted a moment ago; nothing more to try
    }
    try {
      if (prevKey !== null && prevRaw !== null) ls.setItem(prevKey, prevRaw);
      if (handoffRaw !== null) ls.setItem(HANDOFF_PACK_KEY, handoffRaw);
    } catch {
      // it fitted a moment ago; nothing more to try
    }
    // Ejecting other packs frees nothing here (they live in IndexedDB):
    // the copy has to fit beside the saved progress.
    return {
      ok: false,
      error: isQuotaError(e)
        ? 'not enough storage space on this device to open this pack next to your saved progress'
        : storageErrorMessage(e),
    };
  }
  emit();
  return { ok: true };
}

/** Saved-progress summary for any pack id, active or not — read straight
 *  from that pack's namespaced stores. */
export function packProgress(id: string): {
  sessions: number;
  attempts: number;
  lastPractisedAt: number | null;
} {
  const empty = { sessions: 0, attempts: 0, lastPractisedAt: null };
  if (!browser()) return empty;
  try {
    const sessions: { startedAt?: number }[] =
      JSON.parse(window.localStorage.getItem(`quizmill.${id}.sessions.v1`) ?? '[]');
    const attempts: unknown[] =
      JSON.parse(window.localStorage.getItem(`quizmill.${id}.attempts.v1`) ?? '[]');
    if (!Array.isArray(sessions) || !Array.isArray(attempts)) return empty;
    const lastPractisedAt = sessions.reduce<number | null>(
      (max, s) =>
        typeof s?.startedAt === 'number' && (max === null || s.startedAt > max)
          ? s.startedAt
          : max,
      null,
    );
    return { sessions: sessions.length, attempts: attempts.length, lastPractisedAt };
  } catch {
    return empty;
  }
}
