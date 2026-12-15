import { describe, expect, it } from 'vitest';
import {
  builtinRegistry,
  groupListings,
  loadRegistry,
  searchListings,
  REGISTRY_API_URL,
  type PackListing,
} from '@/lib/packRegistry';

function listing(id: string, extra: Partial<PackListing> = {}): PackListing {
  return { id, title: id, description: '', repo: `quizmill/pack-${id}`, ...extra };
}

function apiStub(packs: unknown[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    if (String(input) !== REGISTRY_API_URL) throw new Error('network down');
    return new Response(JSON.stringify({ packs }), { status: 200 });
  }) as typeof fetch;
}

describe('groupListings', () => {
  it('gathers listings under their group, groups in first-appearance order', () => {
    const groups = groupListings([
      listing('c1', { group: 'Claude' }),
      listing('solo'),
      listing('a1', { group: 'AWS' }),
      listing('c2', { group: 'Claude' }),
      listing('a2', { group: 'AWS' }),
    ]);
    expect(groups.map((g) => [g.title, g.listings.map((l) => l.id)])).toEqual([
      ['Claude', ['c1', 'c2']],
      ['AWS', ['a1', 'a2']],
      [null, ['solo']],
    ]);
  });

  it('puts ungrouped listings last, whatever their place in the registry', () => {
    const groups = groupListings([listing('solo'), listing('a1', { group: 'AWS' })]);
    expect(groups.map((g) => g.title)).toEqual(['AWS', null]);
  });

  it('is one untitled group when nothing is grouped', () => {
    const groups = groupListings([listing('x'), listing('y')]);
    expect(groups).toHaveLength(1);
    expect(groups[0].title).toBeNull();
    expect(groups[0].listings.map((l) => l.id)).toEqual(['x', 'y']);
  });

  it('is empty for an empty listing', () => {
    expect(groupListings([])).toEqual([]);
  });
});

describe('searchListings', () => {
  const all = [
    listing('aws-saa', {
      title: 'AWS Solutions Architect Associate',
      description: 'Unofficial practice for the SAA-C03 exam.',
      group: 'AWS',
    }),
    listing('music-theory', { title: 'Music Theory Practice', description: 'Read staves.' }),
  ];

  it('returns everything for a blank query', () => {
    expect(searchListings(all, '   ')).toEqual(all);
  });

  it('matches title, description, id and group, case-insensitively', () => {
    expect(searchListings(all, 'architect').map((l) => l.id)).toEqual(['aws-saa']);
    expect(searchListings(all, 'saa-c03').map((l) => l.id)).toEqual(['aws-saa']);
    expect(searchListings(all, 'STAVES').map((l) => l.id)).toEqual(['music-theory']);
    expect(searchListings(all, 'music-th').map((l) => l.id)).toEqual(['music-theory']);
    expect(searchListings(all, 'aws').map((l) => l.id)).toEqual(['aws-saa']);
  });

  it('needs every word to match, in any order', () => {
    expect(searchListings(all, 'associate aws').map((l) => l.id)).toEqual(['aws-saa']);
    expect(searchListings(all, 'aws music')).toEqual([]);
  });
});

describe('registry groups', () => {
  it('groups the AWS and the Anthropic packs in the committed registry', () => {
    const groups = groupListings(builtinRegistry());
    const byTitle = new Map(groups.map((g) => [g.title, g.listings.map((l) => l.id)]));
    expect(byTitle.get('AWS')).toEqual(expect.arrayContaining(['aws-saa', 'aws-clf']));
    // Shelf order follows the certification ladder: Associate, Developer,
    // then the two Architect tiers.
    expect(byTitle.get('Anthropic')).toEqual([
      'claude-cert-associate',
      'claude-cert-developer',
      'claude-cert',
      'claude-cert-pro',
    ]);
    expect(byTitle.get(null)).toContain('world-capitals');
  });

  it('keeps a group the source sends', async () => {
    const { listings } = await loadRegistry(apiStub([listing('x', { group: 'Languages' })]));
    expect(listings[0].group).toBe('Languages');
  });

  it('drops a malformed group but keeps the entry', async () => {
    for (const bad of [42, '', '   ', 'x'.repeat(41), null]) {
      const { listings } = await loadRegistry(apiStub([{ ...listing('x'), group: bad }]));
      expect(listings.map((l) => l.id)).toEqual(['x']);
      expect(listings[0].group).toBeUndefined();
    }
  });

  // The website API copies out only the fields it knows, so a listing can
  // arrive without the group this build's registry has for it.
  it('fills a missing group from the registry baked into this build', async () => {
    const { listings } = await loadRegistry(
      apiStub([{ id: 'claude-cert', title: 'Claude Cert Practice', repo: 'quizmill/pack-claude-cert' }]),
    );
    expect(listings[0].group).toBe('Anthropic');
  });

  it('files a new pack in a multi-pack repo with its siblings there', async () => {
    const { listings } = await loadRegistry(
      apiStub([
        listing('many-one', { repo: 'acme/packs-many', path: 'many-one', group: 'Acme' }),
        listing('many-two', { repo: 'acme/packs-many', path: 'many-two' }),
        // newer than this build, in a repo the baked registry groups
        listing('aws-brand-new', { repo: 'quizmill/packs-aws', path: 'aws-brand-new' }),
        // a single-pack repo is nobody's sibling
        listing('lonely'),
      ]),
    );
    expect(listings.map((l) => l.group)).toEqual(['Acme', 'Acme', 'AWS', undefined]);
  });
});
