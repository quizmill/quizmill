/**
 * Story journeys — pure rules, no pack and no storage.
 *
 * A journey lays a category's topics out as stops along a story. Nothing
 * about a journey is stored: a stop is CLEARED once every topic in it has
 * at least one star, and stars are derived from attempts. The story is
 * the reward and nothing else: a stop's passage is revealed once every
 * stop before it is cleared (or the stop itself is), while the topics
 * themselves stay open whatever the story has reached — a learner sent to
 * a later topic by a wrong answer is never locked out of its lesson.
 */

export interface JourneyStopState {
  /** Every topic at this stop has a star. */
  cleared: boolean;
  /** The passage is readable: the path has reached this stop. */
  revealed: boolean;
  /** Topics at this stop with at least one star. */
  topicsDone: number;
  topicsTotal: number;
}

export interface JourneyState {
  stops: JourneyStopState[];
  /** Stops cleared, wherever they are on the path. */
  cleared: number;
  /** Index of the stop to work on: the first not yet cleared. Equals
   *  `stops.length` once the journey is complete. */
  current: number;
  complete: boolean;
}

/**
 * Where a learner is on a journey. `stops` is each stop's topic ids;
 * `stars` gives the stars on a topic (missing = none).
 */
export function journeyState(
  stops: readonly (readonly string[])[],
  stars: (topicId: string) => number,
): JourneyState {
  const states: JourneyStopState[] = [];
  let pathOpen = true; // every earlier stop is cleared
  let current = -1;
  for (const [i, topics] of stops.entries()) {
    const topicsDone = topics.filter((id) => stars(id) > 0).length;
    const cleared = topics.length > 0 && topicsDone === topics.length;
    states.push({
      cleared,
      revealed: pathOpen || cleared,
      topicsDone,
      topicsTotal: topics.length,
    });
    if (!cleared) {
      if (current === -1) current = i;
      pathOpen = false;
    }
  }
  const cleared = states.filter((s) => s.cleared).length;
  return {
    stops: states,
    cleared,
    current: current === -1 ? stops.length : current,
    complete: stops.length > 0 && cleared === stops.length,
  };
}

/**
 * What a sealed stop tells the learner. It names the stop to clear only
 * when that one stop is all that stands in the way; with several earlier
 * stops open, naming the first would promise an unlock it does not give.
 */
export function sealedStopHint(state: JourneyState, index: number): string {
  const waiting = state.stops.slice(0, index).flatMap((s, i) => (s.cleared ? [] : [i]));
  const what = waiting.length === 1 ? `stop ${waiting[0] + 1}` : 'the stops before this one';
  return `Clear ${what} to read this part of the story.`;
}

/** A passage split into paragraphs on blank lines. */
export function storyParagraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}
