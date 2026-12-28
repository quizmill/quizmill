/**
 * The ACTIVE pack's topics — what its concept cards turn into once
 * questions link them by `conceptId`.
 *
 * A topic is a concept with at least one question: the Topics page lists
 * them (in concepts.json order, under the category most of their
 * questions sit in), each with its lesson — the concept card in full,
 * with its video — a practice round dealt from its own questions, and
 * the stars earned on it (src/lib/topics.ts). A pack with no linked
 * concepts has no topics and none of this shows.
 */
import type { Attempt } from '@/data/types';
import { latestColdLook } from '@/lib/readiness';
import { TOPIC_MAX_STARS, topicProgress, type TopicProgress } from '@/lib/topics';
import {
  PACK_QUESTION_BY_ID,
  packConcepts,
  packManifest,
  packQuestions,
  type PackCategory,
  type PackConcept,
  type PackQuestion,
} from '@/pack/data';

export interface PackTopic {
  /** The concept id — the topic's key in URLs. */
  id: string;
  concept: PackConcept;
  /** The category most of the topic's questions belong to. */
  categoryKey: string;
  /** The topic's questions, in bank order. */
  questions: PackQuestion[];
}

export interface TopicGroup {
  category: PackCategory;
  topics: PackTopic[];
}

/** Build the topic list from concepts and the bank. Exported for tests;
 *  the app reads the constants below. */
export function buildTopics(
  concepts: readonly PackConcept[],
  questions: readonly PackQuestion[],
): PackTopic[] {
  const byConcept = new Map<string, PackQuestion[]>();
  for (const q of questions) {
    if (!q.conceptId) continue;
    const list = byConcept.get(q.conceptId);
    if (list) list.push(q);
    else byConcept.set(q.conceptId, [q]);
  }
  const topics: PackTopic[] = [];
  for (const concept of concepts) {
    const own = byConcept.get(concept.id);
    if (!own) continue;
    const counts = new Map<string, number>();
    for (const q of own) counts.set(q.categoryKey, (counts.get(q.categoryKey) ?? 0) + 1);
    // Majority category; the first seen wins a tie (Map keeps insertion order).
    let categoryKey = own[0].categoryKey;
    for (const [key, n] of counts) if (n > (counts.get(categoryKey) ?? 0)) categoryKey = key;
    topics.push({ id: concept.id, concept, categoryKey, questions: own });
  }
  return topics;
}

/** Topics under their categories, in manifest order; empty categories dropped. */
export function groupTopics(
  categories: readonly PackCategory[],
  topics: readonly PackTopic[],
): TopicGroup[] {
  return categories
    .map((category) => ({
      category,
      topics: topics.filter((t) => t.categoryKey === category.key),
    }))
    .filter((g) => g.topics.length > 0);
}

export const PACK_TOPICS: PackTopic[] = buildTopics(packConcepts, packQuestions);

export const PACK_TOPIC_BY_ID: ReadonlyMap<string, PackTopic> = new Map(
  PACK_TOPICS.map((t) => [t.id, t]),
);

export const PACK_TOPIC_GROUPS: TopicGroup[] = groupTopics(packManifest.categories, PACK_TOPICS);

/** Whether this pack has a Topics page at all. */
export const topicsEnabled = PACK_TOPICS.length > 0;

/** Every star the pack offers. */
export const PACK_TOPIC_STARS_TOTAL = PACK_TOPICS.length * TOPIC_MAX_STARS;

/** Stars and coverage per topic id, from stored attempts. */
export function topicProgressById(attempts: readonly Attempt[]): Map<string, TopicProgress> {
  const looks = new Map<string, { isCorrect: boolean }[]>();
  for (const a of latestColdLook(attempts, (id) => PACK_QUESTION_BY_ID.get(id)?.conceptId !== undefined)) {
    const topic = PACK_QUESTION_BY_ID.get(a.questionId)?.conceptId;
    if (!topic) continue;
    const list = looks.get(topic);
    if (list) list.push(a);
    else looks.set(topic, [a]);
  }
  return new Map(
    PACK_TOPICS.map((t) => [t.id, topicProgress(t.questions.length, looks.get(t.id) ?? [])]),
  );
}

/** Stars earned across every topic, out of PACK_TOPIC_STARS_TOTAL. */
export function topicStarsEarned(progress: ReadonlyMap<string, TopicProgress>): number {
  let earned = 0;
  for (const p of progress.values()) earned += p.stars;
  return earned;
}

/** How many answers a topic needs before it can be called a weak spot. */
export const FOCUS_MIN_ANSWERED = 4;
/** Below this share right, an answered topic is one to work on. */
export const FOCUS_BELOW_PCT = 80;

/**
 * The learner's weak spots: topics answered enough to judge and still
 * under the bar, weakest first. The Topics page leads with these, so the
 * lessons a learner most needs are the first thing they see.
 */
export function focusTopics(
  progress: ReadonlyMap<string, TopicProgress>,
  limit = 3,
): PackTopic[] {
  return PACK_TOPICS.filter((t) => {
    const p = progress.get(t.id);
    return p !== undefined && p.answered >= FOCUS_MIN_ANSWERED && p.pct < FOCUS_BELOW_PCT;
  })
    .sort((a, b) => (progress.get(a.id)?.pct ?? 0) - (progress.get(b.id)?.pct ?? 0))
    .slice(0, limit);
}

/**
 * The topic to suggest next: the weakest spot when there is one, else the
 * first, in page order, that still has a star to earn — started ones
 * before untouched ones, so a learner finishes what they began. Null when
 * every topic has three stars.
 */
export function nextTopic(progress: ReadonlyMap<string, TopicProgress>): PackTopic | null {
  const focus = focusTopics(progress, 1);
  if (focus.length > 0) return focus[0];
  const ordered = PACK_TOPIC_GROUPS.flatMap((g) => g.topics);
  const open = ordered.filter((t) => (progress.get(t.id)?.stars ?? 0) < TOPIC_MAX_STARS);
  return open.find((t) => (progress.get(t.id)?.answered ?? 0) > 0) ?? open[0] ?? null;
}
