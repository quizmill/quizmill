/**
 * Exam-readiness estimation — "when am I ready to sit this?".
 *
 * The honest version of that question, computed from practice history the
 * way Strava predicts a race time from training. Three deliberate choices
 * keep the number from lying:
 *
 *  1. LATEST COLD LOOK. The mistakes engine re-asks a question until it's
 *     rescued, so counting every (or the latest) answer inflates accuracy
 *     toward eventually-correct — grinding Review would look like mastery.
 *     Instead we take your FIRST answer within each session (same-session
 *     rescue retries don't count) and keep the MOST RECENT session's result.
 *     That resists brute-forcing yet still rises as you genuinely re-learn a
 *     question in a later sitting — the fair proxy for cold exam performance.
 *  2. COVERAGE-GATED. A domain you've barely touched can't be judged; below a
 *     sample floor it's reported as "needs more data", never a confident pass.
 *  3. A CONFIDENCE BAND, not a point. Each domain's accuracy carries a Wilson
 *     interval that widens with small samples; the overall estimate is the
 *     blueprint-weighted (category `weight`) combination. The verdict reads
 *     the band against the pass line, so a borderline learner is told so.
 *
 * Pure functions over plain arrays + injected lookups (the engine never sees
 * question shapes — same boundary as `stats.ts`/`levelNudge`). Attempts carry
 * the category key denormalised as `subject`, so per-domain aggregation needs
 * no join; an optional `inScope` predicate restricts to exam-relevant
 * questions (e.g. a pack's `exam` level band).
 */
import type { Attempt } from '@/data/types';

/** The pack's declared exam goal (mirrors the manifest `exam` block). */
export interface ExamGoal {
  label?: string;
  passPct: number;
  scaled?: boolean;
  questionCount?: number;
}

/** One domain (= pack category) the readiness estimate is built over. */
export interface ReadinessDomainInput {
  key: string;
  label: string;
  /** Blueprint weight (share of the exam). Need not be normalised — the
   *  estimate normalises across the domains given. When all are 0/absent
   *  the caller should pass bank size as the weight instead. */
  weight: number;
  /** In-scope questions in this domain's bank — the coverage denominator. */
  available: number;
}

export type DomainStatus = 'untested' | 'thin' | 'weak' | 'solid';

export interface DomainReadiness {
  key: string;
  label: string;
  /** Normalised share of the exam, as a percentage (domains sum to ~100). */
  weightPct: number;
  /** Distinct in-scope questions answered at least once (first attempts). */
  attempted: number;
  correct: number;
  /** First-attempt accuracy point estimate. */
  accuracyPct: number;
  /** Wilson 95% interval on that accuracy. */
  lowPct: number;
  highPct: number;
  /** attempted / available, as a percentage (capped at 100). */
  coveragePct: number;
  /** Enough first attempts to be counted toward the verdict. */
  judged: boolean;
  status: DomainStatus;
}

export interface ReadinessNudge {
  key: string;
  label: string;
  weightPct: number;
  /** 'cover' = answer more here (too little data); 'improve' = accuracy is
   *  below the pass line. Ordered most-urgent-first by the caller. */
  kind: 'cover' | 'improve';
  accuracyPct: number;
  reason: string;
}

export type ReadinessVerdict =
  | 'no-data'
  | 'not-ready'
  | 'borderline'
  | 'likely'
  | 'ready';

export interface ReadinessReport {
  passPct: number;
  scaled: boolean;
  /** Blueprint-weighted first-attempt accuracy over the JUDGED domains. */
  estimatePct: number;
  lowPct: number;
  highPct: number;
  /** Share of the blueprint (by weight) that has enough data to judge. */
  judgedWeightPct: number;
  verdict: ReadinessVerdict;
  domains: DomainReadiness[];
  /** Where to grind next, most-urgent-first (blueprint-weighted). */
  nudges: ReadinessNudge[];
}

export interface ReadinessOptions {
  /** First attempts needed before a domain counts (capped at its bank size). */
  minDomainSample?: number;
  /** Need at least this share of the blueprint judged before a real verdict. */
  minJudgedWeightPct?: number;
  /** Wilson interval z-score (1.96 ≈ 95%). */
  z?: number;
  /** Restricts which questions count — defaults to all in. */
  inScope?: (questionId: string) => boolean;
  /** Cap on the nudge list. */
  maxNudges?: number;
}

export const DEFAULT_MIN_DOMAIN_SAMPLE = 12;
export const DEFAULT_MIN_JUDGED_WEIGHT_PCT = 50;
const DEFAULT_Z = 1.96;
const DEFAULT_MAX_NUDGES = 3;

/**
 * Wilson score interval for a binomial proportion — a small-sample-honest
 * confidence band that, unlike the normal approximation, stays within [0,1]
 * and widens sensibly when `n` is tiny. Returns [low, high] as fractions.
 */
export function wilsonInterval(
  correct: number,
  n: number,
  z = DEFAULT_Z,
): [number, number] {
  if (n <= 0) return [0, 0];
  const p = correct / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return [Math.max(0, centre - margin), Math.min(1, centre + margin)];
}

/**
 * One attempt per distinct question — that question's most recent "cold
 * look": the FIRST answer in each session (so a rescue loop re-asking until
 * correct can't inflate it), then the MOST RECENT session's result (so
 * genuine re-learning later counts). The engine's canonical de-duplication
 * of a re-answered question: use it anywhere a count or accuracy must be
 * per-question, not per-attempt. Optionally restricted to in-scope questions.
 */
export function latestColdLook(
  attempts: readonly Attempt[],
  inScope: (questionId: string) => boolean = () => true,
): Attempt[] {
  // First attempt per (question, session) = that session's cold look.
  const perSession = new Map<string, Attempt>();
  for (const a of attempts) {
    if (!inScope(a.questionId)) continue;
    const key = `${a.questionId} ${a.sessionId}`;
    const cur = perSession.get(key);
    if (!cur || a.answeredAt < cur.answeredAt) perSession.set(key, a);
  }
  // Most recent cold look per question.
  const latest = new Map<string, Attempt>();
  for (const a of perSession.values()) {
    const cur = latest.get(a.questionId);
    if (!cur || a.answeredAt > cur.answeredAt) latest.set(a.questionId, a);
  }
  return [...latest.values()];
}

export const pct = (frac: number): number => Math.round(frac * 100);

export const sum = (xs: readonly number[]): number => xs.reduce((s, v) => s + v, 0);

/**
 * Each domain's normalised share of the exam, in `domains` order: the
 * blueprint weights when any is set; with no blueprint, bank size, so
 * larger domains count for more; with no bank either, equal shares.
 */
export function blueprintShares(domains: readonly ReadinessDomainInput[]): number[] {
  const weight = domains.map((d) => Math.max(0, d.weight));
  const available = domains.map((d) => Math.max(0, d.available));
  const pick = weight.some((w) => w > 0) ? weight : available;
  const total = sum(pick);
  if (total <= 0) return domains.map(() => 1 / domains.length);
  return pick.map((v) => v / total);
}

interface Tally {
  attempted: number;
  correct: number;
}

const NO_TALLY: Tally = { attempted: 0, correct: 0 };

/** attempted / available, as a percentage (capped at 100). */
const coveragePct = (attempted: number, available: number): number =>
  available > 0 ? Math.min(100, pct(attempted / available)) : 0;

/** Cold looks per category key (the attempt's `subject`). */
function tallyBySubject(looks: readonly Attempt[]): Map<string, Tally> {
  const bySubject = new Map<string, Tally>();
  for (const a of looks) {
    const row = bySubject.get(a.subject) ?? { attempted: 0, correct: 0 };
    row.attempted += 1;
    if (a.isCorrect) row.correct += 1;
    bySubject.set(a.subject, row);
  }
  return bySubject;
}

/** Per-category "latest cold look" accuracy + coverage — the standard
 *  per-category metric for the Progress page (used with or without an exam
 *  goal). Same cold-look basis as the readiness estimate, so the two never
 *  disagree. `available` is the in-scope bank size (the coverage denominator). */
export interface CategoryColdLook {
  key: string;
  label: string;
  /** Distinct in-scope questions answered (one cold look each). */
  attempted: number;
  correct: number;
  accuracyPct: number;
  available: number;
  /** attempted / available, as a percentage (capped at 100). */
  coveragePct: number;
}

export function coldLookByCategory(
  attempts: readonly Attempt[],
  categories: readonly { key: string; label: string; available: number }[],
  opts: { inScope?: (questionId: string) => boolean } = {},
): CategoryColdLook[] {
  const bySubject = tallyBySubject(latestColdLook(attempts, opts.inScope));
  return categories.map((c) => {
    const agg = bySubject.get(c.key) ?? NO_TALLY;
    return {
      key: c.key,
      label: c.label,
      attempted: agg.attempted,
      correct: agg.correct,
      accuracyPct: agg.attempted ? pct(agg.correct / agg.attempted) : 0,
      available: c.available,
      coveragePct: coveragePct(agg.attempted, c.available),
    };
  });
}

/**
 * The verdict reads the confidence band AND the point estimate against the
 * pass line, so a high estimate with a wide band isn't mislabelled. Tiers,
 * most confident first:
 *   ready     — whole band clears the line (low ≥ pass): confident pass
 *   likely    — estimate clears it but the band dips below (low < pass ≤ est):
 *               on track, just not yet certain (usually thin coverage)
 *   borderline— estimate below but band reaches above (est < pass ≤ high)
 *   not-ready — whole band below the line (high < pass)
 * Exported so a report whose band is re-derived (the readiness check reads
 * one sitting as a single sample) lands on the same tiers.
 */
export function verdictFor(
  band: Pick<ReadinessReport, 'estimatePct' | 'lowPct' | 'highPct' | 'judgedWeightPct'>,
  passPct: number,
  minJudgedWeightPct: number = DEFAULT_MIN_JUDGED_WEIGHT_PCT,
): ReadinessVerdict {
  if (band.judgedWeightPct < minJudgedWeightPct) return 'no-data';
  if (band.lowPct >= passPct) return 'ready';
  if (band.estimatePct >= passPct) return 'likely';
  if (band.highPct >= passPct) return 'borderline';
  return 'not-ready';
}

/**
 * Build the full readiness report for an exam goal over its domains.
 *
 * `domains` carries each category's blueprint weight and in-scope bank size;
 * `attempts` is the whole history (this function extracts first attempts and
 * filters scope itself).
 */
export function computeReadiness(
  goal: ExamGoal,
  domains: readonly ReadinessDomainInput[],
  attempts: readonly Attempt[],
  opts: ReadinessOptions = {},
): ReadinessReport {
  const {
    minDomainSample = DEFAULT_MIN_DOMAIN_SAMPLE,
    minJudgedWeightPct = DEFAULT_MIN_JUDGED_WEIGHT_PCT,
    z = DEFAULT_Z,
    inScope,
    maxNudges = DEFAULT_MAX_NUDGES,
  } = opts;

  const bySubject = tallyBySubject(latestColdLook(attempts, inScope));

  const share = blueprintShares(domains);

  const passFrac = goal.passPct / 100;
  /** First attempts a domain needs before it's judged — the sample floor,
   *  capped at the bank size so a tiny domain can still be covered. */
  const gateOf = (d: ReadinessDomainInput): number =>
    Math.min(minDomainSample, Math.max(1, d.available));

  // Built in `domains` order, so domainReports[i] reports domains[i].
  const domainReports: DomainReadiness[] = domains.map((d, i) => {
    const agg = bySubject.get(d.key) ?? NO_TALLY;
    const judged = agg.attempted >= gateOf(d);
    const accFrac = agg.attempted ? agg.correct / agg.attempted : 0;
    const [lo, hi] = wilsonInterval(agg.correct, agg.attempted, z);

    let status: DomainStatus;
    if (agg.attempted === 0) status = 'untested';
    else if (!judged) status = 'thin';
    else if (accFrac >= passFrac) status = 'solid';
    else status = 'weak';

    return {
      key: d.key,
      label: d.label,
      weightPct: pct(share[i]),
      attempted: agg.attempted,
      correct: agg.correct,
      accuracyPct: pct(accFrac),
      lowPct: pct(lo),
      highPct: pct(hi),
      coveragePct: coveragePct(agg.attempted, d.available),
      judged,
      status,
    };
  });

  // Overall estimate: weighted over JUDGED domains only, renormalised. The
  // band sums each domain's weighted Wilson bounds — a conservative,
  // monotone combination (not a rigorous joint CI, but honest and stable).
  const judgedWeight = domainReports.reduce((s, r, i) => (r.judged ? s + share[i] : s), 0);
  const judgedWeightPct = pct(judgedWeight);

  let estimatePct = 0;
  let lowPct = 0;
  let highPct = 0;
  if (judgedWeight > 0) {
    let est = 0;
    let lo = 0;
    let hi = 0;
    domainReports.forEach((r, i) => {
      if (!r.judged) return;
      const w = share[i] / judgedWeight; // renormalise to the judged set
      est += w * (r.accuracyPct / 100);
      lo += w * (r.lowPct / 100);
      hi += w * (r.highPct / 100);
    });
    estimatePct = pct(est);
    lowPct = pct(lo);
    highPct = pct(hi);
  }

  const verdict = verdictFor(
    { estimatePct, lowPct, highPct, judgedWeightPct },
    goal.passPct,
    minJudgedWeightPct,
  );

  // Nudges: one per domain that needs work, urgency = blueprint share × the
  // gap below the pass line. For a judged-weak domain that gap is CONFIRMED
  // (pass − accuracy). For a thin/untested one it's SPECULATIVE: we assume it
  // could be a full pass-gap below, scaled by how little we've seen and
  // discounted (`COVER_SPECULATION`) so a confirmed-weak heavy domain
  // outranks a lightly-unknown one. Both end up on the same 0..1 scale.
  const COVER_SPECULATION = 0.5;
  const nudges: (ReadinessNudge & { urgency: number })[] = [];
  domains.forEach((d, i) => {
    const r = domainReports[i];
    if (r.status === 'untested' || r.status === 'thin') {
      const gate = gateOf(d);
      const deficit = Math.max(0, (gate - r.attempted) / gate);
      nudges.push({
        key: d.key,
        label: d.label,
        weightPct: r.weightPct,
        kind: 'cover',
        accuracyPct: r.accuracyPct,
        reason:
          r.attempted === 0
            ? `Untested — ${r.weightPct}% of the exam, no questions answered yet`
            : `Only ${r.attempted} seen — not enough to judge ${r.weightPct}% of the exam`,
        urgency: share[i] * passFrac * deficit * COVER_SPECULATION,
      });
    } else if (r.status === 'weak') {
      nudges.push({
        key: d.key,
        label: d.label,
        weightPct: r.weightPct,
        kind: 'improve',
        accuracyPct: r.accuracyPct,
        reason: `${r.accuracyPct}% so far — below the ${goal.passPct}% pass line (${r.weightPct}% of the exam)`,
        urgency: share[i] * Math.max(0, (goal.passPct - r.accuracyPct) / 100),
      });
    }
  });
  nudges.sort((a, b) => b.urgency - a.urgency);

  return {
    passPct: goal.passPct,
    scaled: Boolean(goal.scaled),
    estimatePct,
    lowPct,
    highPct,
    judgedWeightPct,
    verdict,
    domains: domainReports,
    nudges: nudges.slice(0, maxNudges).map(({ urgency, ...n }) => n),
  };
}
