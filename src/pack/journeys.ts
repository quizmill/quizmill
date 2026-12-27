/**
 * The ACTIVE pack's story journeys (manifest `journeys`), resolved
 * against its topics. A stop keeps only the topics the pack really has
 * under the journey's category, and a stop left with none is dropped, so
 * a pack edited out from under its journey still renders a sane path.
 */
import { journeyState, type JourneyState } from '@/lib/journeys';
import type { TopicProgress } from '@/lib/topics';
import { packManifest, type PackJourney } from '@/pack/data';
import { PACK_TOPICS, PACK_TOPIC_BY_ID, type PackTopic } from '@/pack/topics';

export interface JourneyStop {
  title: string;
  story: string;
  topics: PackTopic[];
}

export interface Journey {
  category: string;
  title: string;
  emoji?: string;
  image?: string;
  imageAlt?: string;
  intro: string;
  stops: JourneyStop[];
  ending?: string;
  /** The category's topics that sit in no stop, in page order. */
  extras: PackTopic[];
}

/** Resolve manifest journeys against a topic list. Exported for tests. */
export function buildJourneys(
  journeys: readonly PackJourney[],
  topics: readonly PackTopic[],
): Journey[] {
  const byId = new Map(topics.map((t) => [t.id, t]));
  const seen = new Set<string>();
  const built: Journey[] = [];
  for (const j of journeys) {
    if (seen.has(j.category)) continue;
    seen.add(j.category);
    const placed = new Set<string>();
    const stops: JourneyStop[] = [];
    for (const stop of j.stops) {
      const own: PackTopic[] = [];
      for (const id of stop.topics) {
        const topic = byId.get(id);
        if (!topic || topic.categoryKey !== j.category || placed.has(id)) continue;
        placed.add(id);
        own.push(topic);
      }
      if (own.length > 0) stops.push({ title: stop.title, story: stop.story, topics: own });
    }
    if (stops.length === 0) continue;
    built.push({
      category: j.category,
      title: j.title,
      emoji: j.emoji,
      image: j.image,
      imageAlt: j.imageAlt,
      intro: j.intro,
      stops,
      ending: j.ending,
      extras: topics.filter((t) => t.categoryKey === j.category && !placed.has(t.id)),
    });
  }
  return built;
}

export const PACK_JOURNEYS: Journey[] = buildJourneys(packManifest.journeys ?? [], PACK_TOPICS);

export const PACK_JOURNEY_BY_CATEGORY: ReadonlyMap<string, Journey> = new Map(
  PACK_JOURNEYS.map((j) => [j.category, j]),
);

/** Where the learner is on a journey, from the topics' stars. */
export function journeyProgress(
  journey: Journey,
  progress: ReadonlyMap<string, TopicProgress>,
): JourneyState {
  return journeyState(
    journey.stops.map((s) => s.topics.map((t) => t.id)),
    (id) => progress.get(id)?.stars ?? 0,
  );
}

export interface TopicPlace {
  journey: Journey;
  /** 0-based index of the topic's stop. */
  stopIndex: number;
  stop: JourneyStop;
}

/** The stop a topic sits at, if its category has a journey that places it. */
export function topicPlace(topicId: string): TopicPlace | null {
  const topic = PACK_TOPIC_BY_ID.get(topicId);
  if (!topic) return null;
  const journey = PACK_JOURNEY_BY_CATEGORY.get(topic.categoryKey);
  if (!journey) return null;
  const stopIndex = journey.stops.findIndex((s) => s.topics.some((t) => t.id === topicId));
  return stopIndex === -1 ? null : { journey, stopIndex, stop: journey.stops[stopIndex] };
}

/**
 * The stop's next topic still without a star, other than the one just
 * practised: what to carry on with so a stop is finished in one sitting.
 * Null once every other topic at the stop has a star.
 */
export function nextTopicAtStop(
  stop: JourneyStop,
  justPractised: string,
  progress: ReadonlyMap<string, TopicProgress>,
): PackTopic | null {
  return (
    stop.topics.find((t) => t.id !== justPractised && (progress.get(t.id)?.stars ?? 0) === 0) ??
    null
  );
}
