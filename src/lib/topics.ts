/**
 * Topic mastery — the stars a learner earns on one topic (a concept card
 * and the questions that link it by `conceptId`).
 *
 * Derived from attempts like everything else: the caller hands in the
 * topic's bank size and its questions' latest cold looks (readiness.ts's
 * `latestColdLook`, so grinding a rescue loop cannot inflate it), and the
 * stars fall out. Three rungs, each a coverage gate plus — from the second
 * — an accuracy bar, so a star always means "answered enough of it, well
 * enough", never one lucky question:
 *
 *   ★     tried it      — 5 questions answered
 *   ★★    getting good  — 10 answered, 70% of them right
 *   ★★★   mastered      — 20 answered, 85% of them right
 *
 * A topic with fewer questions than a gate asks for is gated on its whole
 * bank instead, so a small topic can still be mastered.
 */

export const TOPIC_MAX_STARS = 3;

/** Coverage gate and accuracy bar per star, easiest first. */
export const TOPIC_STAR_RULES: readonly { answered: number; accuracy: number }[] = [
  { answered: 5, accuracy: 0 },
  { answered: 10, accuracy: 0.7 },
  { answered: 20, accuracy: 0.85 },
];

export interface TopicProgress {
  /** Questions in the topic. */
  total: number;
  /** Distinct questions answered (latest cold look each). */
  answered: number;
  /** How many of those were right. */
  correct: number;
  /** Whole-number accuracy over the answered questions; 0 when none. */
  pct: number;
  /** 0–3. */
  stars: number;
  /** What the next star still needs, or null at three stars (or for an
   *  empty topic, which has nothing to earn). */
  next: { answered: number; accuracyPct: number } | null;
}

export function topicProgress(
  total: number,
  looks: readonly { isCorrect: boolean }[],
): TopicProgress {
  const answered = Math.min(looks.length, total);
  const correct = Math.min(looks.filter((a) => a.isCorrect).length, answered);
  const accuracy = answered === 0 ? 0 : correct / answered;
  let stars = 0;
  if (total > 0) {
    for (const rule of TOPIC_STAR_RULES) {
      if (answered >= Math.min(rule.answered, total) && accuracy >= rule.accuracy) stars += 1;
      else break;
    }
  }
  const rule = total > 0 ? TOPIC_STAR_RULES[stars] : undefined;
  return {
    total,
    answered,
    correct,
    pct: Math.round(accuracy * 100),
    stars,
    next: rule
      ? { answered: Math.min(rule.answered, total), accuracyPct: Math.round(rule.accuracy * 100) }
      : null,
  };
}

/** One line on what the next star takes, e.g. "Answer 4 more for ★★",
 *  "Answer 2 more and reach 85% right for ★★★" or "Get to 85% right for ★★★". Null when there is no next star. */
export function nextStarHint(p: TopicProgress): string | null {
  if (!p.next) return null;
  const target = '★'.repeat(p.stars + 1);
  const more = p.next.answered - p.answered;
  const below = p.pct < p.next.accuracyPct;
  if (more > 0) {
    return below
      ? `Answer ${more} more and reach ${p.next.accuracyPct}% right for ${target}`
      : `Answer ${more} more for ${target}`;
  }
  return `Get to ${p.next.accuracyPct}% right for ${target}`;
}

/**
 * The YouTube video id in a watch / share / embed / shorts URL, or null
 * for any other URL. Lets a lesson play a YouTube video in place (from
 * the privacy-enhanced host, only once tapped); anything else is a link.
 */
export function youtubeVideoId(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m)\./, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = u.pathname.slice(1);
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else {
      const m = /^\/(?:embed|shorts|live)\/([^/]+)/.exec(u.pathname);
      id = m ? m[1] : null;
    }
  }
  return id && /^[\w-]{6,20}$/.test(id) ? id : null;
}
