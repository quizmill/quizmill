import { describe, expect, it } from 'vitest';
import { nextStarHint, topicProgress, youtubeVideoId } from '@/lib/topics';
import { buildTopics, groupTopics } from '@/pack/topics';
import type { PackConcept, PackQuestion } from '@/pack/data';

const looks = (right: number, wrong: number) => [
  ...Array.from({ length: right }, () => ({ isCorrect: true })),
  ...Array.from({ length: wrong }, () => ({ isCorrect: false })),
];

describe('topicProgress', () => {
  it('gives no stars to an untouched topic and says what the first takes', () => {
    const p = topicProgress(40, []);
    expect(p).toMatchObject({ total: 40, answered: 0, correct: 0, pct: 0, stars: 0 });
    expect(nextStarHint(p)).toBe('Answer 5 more for ★');
  });

  it('gives the first star for five answers, however they went', () => {
    expect(topicProgress(40, looks(1, 4)).stars).toBe(1);
    expect(topicProgress(40, looks(4, 0)).stars).toBe(0);
  });

  it('gates the second star on ten answers and 70% right', () => {
    expect(topicProgress(40, looks(7, 3)).stars).toBe(2);
    expect(topicProgress(40, looks(6, 4)).stars).toBe(1);
    expect(topicProgress(40, looks(9, 0)).stars).toBe(1);
  });

  it('gates the third star on twenty answers and 85% right', () => {
    expect(topicProgress(40, looks(17, 3)).stars).toBe(3);
    expect(topicProgress(40, looks(16, 4)).stars).toBe(2);
    expect(topicProgress(40, looks(19, 0)).stars).toBe(2);
    expect(nextStarHint(topicProgress(40, looks(17, 3)))).toBeNull();
  });

  it('gates a small topic on its whole bank, so it can still be mastered', () => {
    expect(topicProgress(3, looks(3, 0)).stars).toBe(3);
    expect(topicProgress(3, looks(2, 0)).stars).toBe(0);
    expect(topicProgress(12, looks(11, 1)).stars).toBe(3);
  });

  it('never counts more looks than the topic has questions', () => {
    expect(topicProgress(3, looks(5, 0))).toMatchObject({ answered: 3, correct: 3, pct: 100 });
  });

  it('has nothing to earn on an empty topic', () => {
    const p = topicProgress(0, []);
    expect(p.stars).toBe(0);
    expect(p.next).toBeNull();
  });

  it('names both gates when both are still short', () => {
    expect(nextStarHint(topicProgress(40, looks(13, 5)))).toBe(
      'Answer 2 more and reach 85% right for ★★★',
    );
    expect(nextStarHint(topicProgress(40, looks(16, 2)))).toBe('Answer 2 more for ★★★');
    expect(nextStarHint(topicProgress(40, looks(16, 6)))).toBe('Get to 85% right for ★★★');
  });
});

describe('youtubeVideoId', () => {
  it('reads the id from watch, share, embed and shorts URLs', () => {
    expect(youtubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(youtubeVideoId('https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=10s')).toBe('dQw4w9WgXcQ');
    expect(youtubeVideoId('https://youtu.be/dQw4w9WgXcQ?si=abc')).toBe('dQw4w9WgXcQ');
    expect(youtubeVideoId('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(youtubeVideoId('https://www.youtube.com/shorts/-FCj7ED8xxw')).toBe('-FCj7ED8xxw');
  });

  it('is null for anything else', () => {
    expect(youtubeVideoId('https://vimeo.com/123456')).toBeNull();
    expect(youtubeVideoId('https://www.youtube.com/@channel')).toBeNull();
    expect(youtubeVideoId('https://www.youtube.com/watch?v=<script>')).toBeNull();
    expect(youtubeVideoId('https://notyoutube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(youtubeVideoId('not a url')).toBeNull();
  });
});

describe('buildTopics', () => {
  const concept = (id: string): PackConcept => ({ id, title: id, body: 'A body of twenty characters.' });
  const question = (id: string, categoryKey: string, conceptId?: string) =>
    ({ id, categoryKey, conceptId }) as PackQuestion;

  it('makes a topic of each concept with questions, in concept order', () => {
    const topics = buildTopics(
      [concept('b'), concept('unused'), concept('a')],
      [question('q1', 'x', 'a'), question('q2', 'y', 'b'), question('q3', 'x', 'a'), question('q4', 'x')],
    );
    expect(topics.map((t) => t.id)).toEqual(['b', 'a']);
    expect(topics[1].questions.map((q) => q.id)).toEqual(['q1', 'q3']);
  });

  it('files a topic under the category most of its questions sit in', () => {
    const [topic] = buildTopics(
      [concept('a')],
      [question('q1', 'x', 'a'), question('q2', 'y', 'a'), question('q3', 'y', 'a')],
    );
    expect(topic.categoryKey).toBe('y');
  });

  it('groups topics by category in manifest order and drops empty ones', () => {
    const topics = buildTopics(
      [concept('a'), concept('b')],
      [question('q1', 'y', 'a'), question('q2', 'x', 'b')],
    );
    const groups = groupTopics(
      [
        { key: 'x', label: 'X' },
        { key: 'empty', label: 'Empty' },
        { key: 'y', label: 'Y' },
      ],
      topics,
    );
    expect(groups.map((g) => [g.category.key, g.topics.map((t) => t.id)])).toEqual([
      ['x', ['b']],
      ['y', ['a']],
    ]);
  });
});
