import { describe, expect, it } from 'vitest';
import { journeyState, sealedStopHint, storyParagraphs } from '@/lib/journeys';
import { buildJourneys, nextTopicAtStop } from '@/pack/journeys';
import type { TopicProgress } from '@/lib/topics';
import type { PackTopic } from '@/pack/topics';
import { validatePack } from '../tools/pack/schema';
import manifest from '../content/pack-demo/pack.json';
import questions from '../content/pack-demo/questions.json';
import concepts from '../content/pack-demo/concepts.json';

const stars = (map: Record<string, number>) => (id: string) => map[id] ?? 0;

describe('journeyState', () => {
  const stops = [['a', 'b'], ['c'], ['d']];

  it('starts at the first stop with only its passage revealed', () => {
    const s = journeyState(stops, stars({}));
    expect(s.current).toBe(0);
    expect(s.cleared).toBe(0);
    expect(s.complete).toBe(false);
    expect(s.stops.map((x) => x.revealed)).toEqual([true, false, false]);
  });

  it('needs a star on every topic to clear a stop', () => {
    const s = journeyState(stops, stars({ a: 2 }));
    expect(s.stops[0]).toEqual({ cleared: false, revealed: true, topicsDone: 1, topicsTotal: 2 });
    expect(s.current).toBe(0);
  });

  it('moves on and reveals the next passage when a stop is cleared', () => {
    const s = journeyState(stops, stars({ a: 1, b: 3 }));
    expect(s.current).toBe(1);
    expect(s.cleared).toBe(1);
    expect(s.stops.map((x) => x.revealed)).toEqual([true, true, false]);
  });

  it('reveals a stop cleared out of order without moving the path past a gap', () => {
    const s = journeyState(stops, stars({ d: 1 }));
    expect(s.current).toBe(0);
    expect(s.cleared).toBe(1);
    expect(s.stops.map((x) => x.revealed)).toEqual([true, false, true]);
  });

  it('tells a sealed stop what still has to be cleared', () => {
    // Nothing cleared: stop 3 waits on stops 1 AND 2, so naming stop 1
    // alone would promise an unlock that clearing it does not give.
    const none = journeyState(stops, stars({}));
    expect(sealedStopHint(none, 1)).toBe('Clear stop 1 to read this part of the story.');
    expect(sealedStopHint(none, 2)).toBe(
      'Clear the stops before this one to read this part of the story.',
    );
    // Only one earlier stop is left: name it.
    const first = journeyState(stops, stars({ a: 1, b: 1 }));
    expect(sealedStopHint(first, 2)).toBe('Clear stop 2 to read this part of the story.');
  });

  it('is complete when every stop is cleared', () => {
    const s = journeyState(stops, stars({ a: 1, b: 1, c: 1, d: 1 }));
    expect(s.complete).toBe(true);
    expect(s.current).toBe(3);
  });

  it('is never complete with no stops', () => {
    expect(journeyState([], stars({})).complete).toBe(false);
  });
});

describe('storyParagraphs', () => {
  it('splits on blank lines and drops empties', () => {
    expect(storyParagraphs('One.\n\nTwo.\n \n\nThree.')).toEqual(['One.', 'Two.', 'Three.']);
  });
});

describe('buildJourneys', () => {
  const topic = (id: string, categoryKey: string) =>
    ({ id, categoryKey, concept: { id, title: id, body: '' }, questions: [] }) as unknown as PackTopic;
  const topics = [topic('a', 'x'), topic('b', 'x'), topic('c', 'x'), topic('d', 'y')];

  it('keeps only the category’s own topics, drops empty stops and lists the rest as extras', () => {
    const [j] = buildJourneys(
      [
        {
          category: 'x',
          title: 'T',
          intro: 'i',
          stops: [
            { title: 's1', story: 'p', topics: ['a', 'd', 'gone'] },
            { title: 's2', story: 'p', topics: ['d'] },
            { title: 's3', story: 'p', topics: ['a', 'b'] },
          ],
        },
      ],
      topics,
    );
    expect(j.stops.map((s) => [s.title, s.topics.map((t) => t.id)])).toEqual([
      ['s1', ['a']],
      ['s3', ['b']],
    ]);
    expect(j.extras.map((t) => t.id)).toEqual(['c']);
  });

  it('drops a journey with no usable stop and a second journey for one category', () => {
    const built = buildJourneys(
      [
        { category: 'y', title: 'Gone', intro: 'i', stops: [{ title: 's', story: 'p', topics: ['a'] }] },
        { category: 'x', title: 'First', intro: 'i', stops: [{ title: 's', story: 'p', topics: ['a'] }] },
        { category: 'x', title: 'Second', intro: 'i', stops: [{ title: 's', story: 'p', topics: ['b'] }] },
      ],
      topics,
    );
    expect(built.map((j) => j.title)).toEqual(['First']);
  });
});

describe('nextTopicAtStop', () => {
  const topic = (id: string) =>
    ({ id, categoryKey: 'x', concept: { id, title: id, body: '' }, questions: [] }) as unknown as PackTopic;
  const stop = { title: 's', story: 'p', topics: [topic('a'), topic('b'), topic('c')] };
  const withStars = (map: Record<string, number>) =>
    new Map(Object.entries(map).map(([id, stars]) => [id, { stars } as TopicProgress]));

  it('points at the first other topic without a star', () => {
    expect(nextTopicAtStop(stop, 'a', withStars({ a: 1 }))?.id).toBe('b');
    expect(nextTopicAtStop(stop, 'b', withStars({ b: 1 }))?.id).toBe('a');
    expect(nextTopicAtStop(stop, 'a', withStars({ a: 1, b: 2 }))?.id).toBe('c');
  });

  it('is null once the rest of the stop has stars', () => {
    expect(nextTopicAtStop(stop, 'c', withStars({ a: 1, b: 1 }))).toBeNull();
  });
});

describe('journey validation', () => {
  const base = { manifest, questions, concepts };
  const withJourneys = (journeys: unknown) =>
    validatePack({ ...base, manifest: { ...manifest, journeys } });
  const journey = (over: Record<string, unknown>) => ({
    category: 'planets',
    title: 'A journey',
    intro: 'Once.',
    stops: [{ title: 'One', story: 'Then.', topics: ['greenhouse-effect'] }],
    ...over,
  });

  it('accepts the demo pack’s journey', () => {
    expect(validatePack(base).errors).toEqual([]);
  });

  it('rejects an unknown category, a topic with no questions and a topic from another category', () => {
    expect(withJourneys([journey({ category: 'nope' })]).errors.join('\n')).toContain(
      'journeys[nope]: category not declared in categories',
    );
    expect(
      withJourneys([journey({ stops: [{ title: 'One', story: 'x', topics: ['missing'] }] })]).errors.join('\n'),
    ).toContain('topic "missing" not found in concepts.json');
    expect(withJourneys([journey({ category: 'space-exploration' })]).errors.join('\n')).toContain(
      'topic "greenhouse-effect" belongs to category "planets", not "space-exploration"',
    );
  });

  it('takes a pack-relative image path for the illustration and nothing else', () => {
    expect(withJourneys([journey({ image: 'art/sea.svg', imageAlt: 'The sea' })]).errors).toEqual([]);
    expect(withJourneys([journey({ image: 'https://example.com/sea.png' })]).errors.join('\n')).toContain(
      'journeys.0.image',
    );
    expect(withJourneys([journey({ image: '../sea.svg' })]).errors.join('\n')).toContain(
      'journeys.0.image',
    );
  });

  it('rejects a topic placed twice and two journeys for one category', () => {
    const errors = withJourneys([journey({}), journey({})]).errors.join('\n');
    expect(errors).toContain('a category can have only one journey');
    expect(errors).toContain('topic "greenhouse-effect" is in more than one stop');
  });
});
