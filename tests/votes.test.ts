import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadVotes, onMutation, recordVote, type Mutation } from '@/lib/storage';

// Minimal localStorage so the storage module (node test env) has a window.
function fakeLocalStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

beforeEach(() => {
  vi.stubGlobal('window', { localStorage: fakeLocalStorage() });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('question votes (storage)', () => {
  it('upserts one vote per question, keeping a comment only on a downvote', () => {
    recordVote('q1', 'up', 'ignored on an upvote', 100);
    expect(loadVotes()).toEqual([{ questionId: 'q1', vote: 'up', votedAt: 100 }]);

    recordVote('q1', 'down', 'typo in option B', 200);
    recordVote('q2', 'up', undefined, 300);
    expect(loadVotes()).toEqual([
      { questionId: 'q1', vote: 'down', votedAt: 200, comment: 'typo in option B' },
      { questionId: 'q2', vote: 'up', votedAt: 300 },
    ]);
  });

  it('emits upsert and delete mutations, and nothing for clearing an absent vote', () => {
    const seen: Mutation[] = [];
    const off = onMutation((m) => seen.push(m));
    recordVote('q-none', null);
    recordVote('q1', 'up', undefined, 100);
    recordVote('q1', null);
    off();
    expect(seen).toEqual([
      { table: 'votes', row: { questionId: 'q1', vote: 'up', votedAt: 100 } },
      { table: 'votes', op: 'delete', questionId: 'q1' },
    ]);
    expect(loadVotes()).toEqual([]);
  });
});
