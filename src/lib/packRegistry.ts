/**
 * The pack registry, from inside the app — the discovery half of the pack
 * library. Mirrors the website's `lib/registry` (quizmill/website), which
 * serves the ENRICHED listing CORS-open at quizmill.dev/api/registry,
 * edge-cached, from the same source of truth: this repo's
 * tools/pack/registry.json (community packs are PR'd there).
 *
 * Three sources, best first, so browsing degrades instead of breaking:
 *   1. the website API — enriched with each pack's own manifest
 *      (theme colour, categories, question count);
 *   2. the raw registry JSON on GitHub — registry fields only;
 *   3. the registry BAKED into this build — works fully offline
 *      (inserting still needs the network to fetch the pack itself).
 *
 * Fetch-injected and framework-free, like the website module it mirrors.
 */
import bakedRegistry from '../../tools/pack/registry.json';

export interface RegistryEntry {
  id: string;
  title: string;
  description: string;
  repo: string; // "owner/name"
  /** Directory inside `repo` that holds the pack, when the repo holds
   *  several. Absent = the repo root. */
  path?: string;
  /** The family this pack is browsed under ("AWS"), shown as a heading
   *  in the app's pack browser. Absent = listed on its own. */
  group?: string;
}

/** Registry entry, possibly enriched by the website API from the pack's
 *  own pack.json. All enrichment fields are best-effort. */
export interface PackListing extends RegistryEntry {
  themeColor?: string;
  homeSubtitle?: string;
  categories?: { key: string; label: string }[];
  questionCount?: number;
  schemaVersion?: number;
}

export type RegistrySource = 'api' | 'raw' | 'builtin';

export interface RegistryResult {
  listings: PackListing[];
  source: RegistrySource;
}

export const REGISTRY_API_URL = 'https://quizmill.dev/api/registry';
export const REGISTRY_RAW_URL =
  'https://raw.githubusercontent.com/quizmill/quizmill/main/tools/pack/registry.json';

/** The GitHub URL an entry installs from: the repo, or the pack's
 *  directory in it — feed it to `fetchPackFromUrl`, which rewrites either
 *  form to raw HEAD (any default branch). */
export function registryRepoUrl(entry: RegistryEntry): string {
  const repo = `https://github.com/${entry.repo}`;
  return entry.path ? `${repo}/tree/HEAD/${entry.path}` : repo;
}

/** A relative directory of plain name segments. The path ends up in a
 *  fetched URL, so nothing that could climb out of the repo or smuggle in
 *  a query gets through. */
function isRepoPath(path: unknown): boolean {
  return (
    typeof path === 'string' &&
    path.split('/').every((s) => /^[\w.-]+$/.test(s) && s !== '.' && s !== '..')
  );
}

function isEntry(p: unknown): p is PackListing {
  const e = p as RegistryEntry;
  return (
    !!p &&
    typeof e.id === 'string' &&
    typeof e.title === 'string' &&
    typeof e.repo === 'string' &&
    /^[\w.-]+\/[\w.-]+$/.test(e.repo) &&
    (e.path === undefined || isRepoPath(e.path))
  );
}

/** A group is a heading on screen: a short, non-blank string. */
const MAX_GROUP_LENGTH = 40;

function isGroup(group: unknown): group is string {
  return typeof group === 'string' && group.trim() !== '' && group.length <= MAX_GROUP_LENGTH;
}

/** A malformed group costs the entry its group, not its place in the list. */
function sanitize(packs: unknown): PackListing[] {
  if (!Array.isArray(packs)) return [];
  return packs.filter(isEntry).map(({ group, ...e }) => ({
    ...e,
    description: e.description ?? '',
    ...(isGroup(group) ? { group: group.trim() } : {}),
  }));
}

/** The registry compiled into this build — the always-available floor. */
export function builtinRegistry(): PackListing[] {
  const packs = sanitize((bakedRegistry as { packs?: unknown }).packs);
  return withGroups(packs, packs);
}

/**
 * Give ungrouped listings the group this build can work out for them, so
 * the browser groups the same way whichever source answered:
 *   - the website API copies out only the fields it knows, so a listing
 *     may arrive without the group the baked registry has for its id;
 *   - a pack in a directory of a multi-pack repo (`path`) belongs with
 *     the grouped packs of that repo — one published after this build, or
 *     listed without a group, still lands in its family.
 * A group the source sent always wins.
 */
function withGroups(listings: PackListing[], baked: PackListing[]): PackListing[] {
  const known = [...listings, ...baked].filter((l) => l.group);
  const byId = new Map(baked.map((l) => [l.id, l.group]));
  return listings.map((l) => {
    if (l.group) return l;
    const group =
      byId.get(l.id) ?? (l.path ? known.find((k) => k.path && k.repo === l.repo)?.group : undefined);
    return group ? { ...l, group } : l;
  });
}

/** One heading in the pack browser. `title: null` holds the packs that
 *  belong to no group. */
export interface RegistryGroup {
  title: string | null;
  listings: PackListing[];
}

/**
 * Listings gathered under their group: groups in the order the registry
 * first names them, packs in registry order inside each, the ungrouped
 * ones last.
 */
export function groupListings(listings: PackListing[]): RegistryGroup[] {
  const groups = new Map<string, PackListing[]>();
  const ungrouped: PackListing[] = [];
  for (const l of listings) {
    if (!l.group) ungrouped.push(l);
    else groups.set(l.group, [...(groups.get(l.group) ?? []), l]);
  }
  const out: RegistryGroup[] = [...groups].map(([title, ls]) => ({ title, listings: ls }));
  if (ungrouped.length > 0) out.push({ title: null, listings: ungrouped });
  return out;
}

/** The listings matching every word of `query` somewhere in their title,
 *  description, id or group. A blank query matches everything. */
export function searchListings(listings: PackListing[], query: string): PackListing[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return listings;
  return listings.filter((l) => {
    const haystack = [l.title, l.description, l.id, l.group ?? ''].join('\n').toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}

async function tryFetch(
  url: string,
  fetchImpl: typeof fetch,
): Promise<PackListing[] | null> {
  try {
    const res = await fetchImpl(url);
    if (!res.ok) return null;
    const body = (await res.json()) as { packs?: unknown };
    const listings = sanitize(body.packs);
    return listings.length > 0 ? listings : null;
  } catch {
    return null;
  }
}

/**
 * Load the freshest registry listing reachable right now. Never throws —
 * the baked registry is the floor, so the browse UI always has something
 * to show.
 */
export async function loadRegistry(
  fetchImpl: typeof fetch = fetch,
): Promise<RegistryResult> {
  const baked = builtinRegistry();
  const api = await tryFetch(REGISTRY_API_URL, fetchImpl);
  if (api) return { listings: withGroups(api, baked), source: 'api' };
  const raw = await tryFetch(REGISTRY_RAW_URL, fetchImpl);
  if (raw) return { listings: withGroups(raw, baked), source: 'raw' };
  return { listings: baked, source: 'builtin' };
}
