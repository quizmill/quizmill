// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PacksPage } from '@/components/PacksPage';
import { loadRegistry, type PackListing } from '@/lib/packRegistry';

// The listing is handed in per test; nothing here may touch the network.
vi.mock('@/lib/packRegistry', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/packRegistry')>();
  return { ...mod, loadRegistry: vi.fn(async () => ({ source: 'api', listings: [] })) };
});
vi.mock('@/lib/packAssets', () => ({
  cachePackAssets: vi.fn(async () => ({ total: 0, cached: 0 })),
}));
const fetchPackFromUrl = vi.hoisted(() =>
  vi.fn<(url: string) => Promise<never>>(() => new Promise<never>(() => {})),
);
vi.mock('@/lib/packInsert', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/packInsert')>();
  return { ...mod, fetchPackFromUrl };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

/**
 * The published-pack browser on /packs. A registry of a few packs is a
 * plain list; once packs come in families (several certifications from
 * one vendor) each family folds into a group the learner opens, and a
 * search field finds a pack across all of them.
 */

function listing(id: string, extra: Partial<PackListing> = {}): PackListing {
  return { id, title: `Title of ${id}`, description: `About ${id}.`, repo: `quizmill/pack-${id}`, ...extra };
}

const GROUPED: PackListing[] = [
  listing('claude-one', { group: 'Anthropic' }),
  listing('claude-two', { group: 'Anthropic' }),
  listing('aws-one', { group: 'AWS', description: 'Networking and governance.' }),
  listing('aws-two', { group: 'AWS' }),
  listing('aws-three', { group: 'AWS' }),
  listing('capitals'),
  listing('music'),
];

let container: HTMLDivElement;
let root: Root | undefined;

beforeEach(() => {
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = undefined;
  container.remove();
  vi.clearAllMocks();
});

async function render(listings: PackListing[]) {
  vi.mocked(loadRegistry).mockResolvedValueOnce({ source: 'api', listings });
  await act(async () => {
    root = createRoot(container);
    root.render(<PacksPage />);
  });
  await act(async () => {});
}

const q = <T extends HTMLElement>(testId: string) =>
  container.querySelector<T>(`[data-testid="${testId}"]`);
const row = (id: string) => q<HTMLElement>(`registry-listing-${id}`);
const groupToggle = (key: string) => q<HTMLButtonElement>(`registry-group-${key}`);

async function type(text: string) {
  const input = q<HTMLInputElement>('registry-search');
  if (!input) throw new Error('no search field');
  await act(async () => {
    // Through the prototype setter: React's value tracker swallows a change
    // made through the element's own property.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('PacksPage registry browser — groups', () => {
  it('folds each group away behind a header that names it and counts its packs', async () => {
    await render(GROUPED);

    const aws = groupToggle('aws');
    expect(aws, 'AWS group header').toBeTruthy();
    expect(aws!.textContent).toContain('AWS');
    expect(aws!.textContent).toContain('3 packs');
    expect(aws!.getAttribute('aria-expanded')).toBe('false');
    expect(groupToggle('anthropic')!.textContent).toContain('2 packs');

    // Folded: the grouped packs are not on the page yet…
    expect(row('aws-one')).toBeNull();
    expect(row('claude-one')).toBeNull();
    // …the ungrouped ones are, under their own heading.
    expect(row('capitals')).toBeTruthy();
    expect(row('music')).toBeTruthy();
    expect(q('registry-browser')!.textContent).toContain('More packs');
  });

  it('opens and closes a group on tap, one group at a time', async () => {
    await render(GROUPED);
    await act(async () => {
      groupToggle('aws')!.click();
    });
    expect(groupToggle('aws')!.getAttribute('aria-expanded')).toBe('true');
    expect(row('aws-one')).toBeTruthy();
    expect(row('aws-three')).toBeTruthy();
    expect(q('registry-insert-aws-two')).toBeTruthy();
    expect(row('claude-one'), 'the other group stays folded').toBeNull();

    await act(async () => {
      groupToggle('aws')!.click();
    });
    expect(row('aws-one')).toBeNull();
  });

  it('inserts a pack from inside an opened group', async () => {
    await render(GROUPED);
    await act(async () => {
      groupToggle('anthropic')!.click();
    });
    await act(async () => {
      q<HTMLButtonElement>('registry-insert-claude-two')!.click();
    });
    expect(fetchPackFromUrl).toHaveBeenCalledWith('https://github.com/quizmill/pack-claude-two');
    expect(q('registry-insert-claude-two')!.textContent).toContain('Inserting…');
  });

  it('says how many of a folded group are already on the shelf', async () => {
    // The build's own pack is "on the shelf" by definition.
    const { buildTimeManifest } = await import('@/pack/source');
    await render([
      listing(buildTimeManifest.id, { group: 'AWS' }),
      ...GROUPED,
    ]);
    expect(groupToggle('aws')!.textContent).toContain('4 packs');
    expect(groupToggle('aws')!.textContent).toContain('1 on your shelf');
    expect(groupToggle('anthropic')!.textContent).not.toContain('on your shelf');
  });

  it('points each header at its own list, even when two headings slug alike', async () => {
    // "C++" and "C#" both slug to "c"; the non-Latin pair both slug to "".
    await render([
      listing('cpp-one', { group: 'C++' }),
      listing('csharp-one', { group: 'C#' }),
      listing('ja-one', { group: '日本語' }),
      listing('zh-one', { group: '中文' }),
    ]);
    const headers = [
      ...container.querySelectorAll<HTMLButtonElement>('[data-testid^="registry-group-"]'),
    ];
    expect(headers).toHaveLength(4);
    for (const header of headers) {
      await act(async () => {
        header.click();
      });
    }

    const controlled = headers.map((h) => h.getAttribute('aria-controls')!);
    expect(new Set(controlled).size, 'one list id per group').toBe(4);
    const ids = [...container.querySelectorAll('[id]')].map((el) => el.id);
    expect(new Set(ids).size, 'no id appears twice on the page').toBe(ids.length);

    const packs = ['cpp-one', 'csharp-one', 'ja-one', 'zh-one'];
    headers.forEach((header, i) => {
      const list = container.querySelector(`[id="${header.getAttribute('aria-controls')}"]`);
      expect(list, `list of ${header.textContent}`).toBeTruthy();
      expect(list!.querySelectorAll('[data-testid^="registry-listing-"]')).toHaveLength(1);
      expect(list!.querySelector(`[data-testid="registry-listing-${packs[i]}"]`)).toBeTruthy();
    });
  });

  it('stays a plain list, with no headers, when no pack is grouped', async () => {
    await render([listing('capitals'), listing('music')]);
    expect(row('capitals')).toBeTruthy();
    expect(row('music')).toBeTruthy();
    expect(container.querySelector('[data-testid^="registry-group-"]')).toBeNull();
    expect(q('registry-browser')!.textContent).not.toContain('More packs');
    // Two packs need no search field either.
    expect(q('registry-search')).toBeNull();
  });
});

describe('PacksPage registry browser — long descriptions', () => {
  const LONG = `${'A description that runs well past three lines. '.repeat(8)}The very end.`;
  const proto = HTMLElement.prototype;
  let saved: (PropertyDescriptor | undefined)[];

  // happy-dom lays nothing out: stand in for it. A clamped paragraph is
  // three lines (60px) tall; its text needs 20px per 60 characters.
  beforeEach(() => {
    saved = [
      Object.getOwnPropertyDescriptor(proto, 'scrollHeight'),
      Object.getOwnPropertyDescriptor(proto, 'clientHeight'),
    ];
    const needs = (el: HTMLElement) => Math.ceil((el.textContent ?? '').length / 60) * 20;
    Object.defineProperty(proto, 'scrollHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return needs(this);
      },
    });
    Object.defineProperty(proto, 'clientHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.className.includes('line-clamp') ? Math.min(60, needs(this)) : needs(this);
      },
    });
  });

  afterEach(() => {
    for (const [i, name] of (['scrollHeight', 'clientHeight'] as const).entries()) {
      if (saved[i]) Object.defineProperty(proto, name, saved[i]!);
      else delete (proto as unknown as Record<string, unknown>)[name];
    }
  });

  const more = (id: string) => q<HTMLButtonElement>(`registry-description-more-${id}`);
  const text = (id: string) => q<HTMLElement>(`registry-description-${id}`);

  it('lets the reader open a description that is cut off, and fold it again', async () => {
    await render([listing('long', { description: LONG }), listing('short')]);

    expect(text('long')!.className).toContain('line-clamp-3');
    const button = more('long');
    expect(button, 'a way to read the rest').toBeTruthy();
    expect(button!.textContent).toContain('More');
    expect(button!.getAttribute('aria-expanded')).toBe('false');
    expect(button!.getAttribute('aria-controls')).toBe(text('long')!.id);

    await act(async () => {
      button!.click();
    });
    expect(text('long')!.className, 'no longer clamped').not.toContain('line-clamp');
    expect(text('long')!.textContent).toContain('The very end.');
    expect(more('long')!.textContent).toContain('Less');
    expect(more('long')!.getAttribute('aria-expanded')).toBe('true');

    await act(async () => {
      more('long')!.click();
    });
    expect(text('long')!.className).toContain('line-clamp-3');
    expect(more('long')!.textContent).toContain('More');
  });

  it('offers nothing to open on a description that already fits', async () => {
    await render([listing('long', { description: LONG }), listing('short')]);
    expect(text('short')!.textContent).toBe('About short.');
    expect(more('short')).toBeNull();
  });
});

describe('PacksPage registry browser — search', () => {
  it('finds packs across folded groups and shows them without a tap', async () => {
    await render(GROUPED);
    await type('governance');

    expect(row('aws-one'), 'the match, though its group was folded').toBeTruthy();
    expect(row('aws-two')).toBeNull();
    expect(row('capitals')).toBeNull();
    // Only the group with a match is left, counting what matched.
    expect(groupToggle('aws')!.textContent).toContain('1 pack');
    expect(groupToggle('anthropic')).toBeNull();
  });

  it('matches a group by its name', async () => {
    await render(GROUPED);
    await type('anthropic');
    expect(row('claude-one')).toBeTruthy();
    expect(row('claude-two')).toBeTruthy();
    expect(row('aws-one')).toBeNull();
  });

  it('says so when nothing matches, and recovers when the field is cleared', async () => {
    await render(GROUPED);
    await type('zzz-no-such-pack');
    expect(q('registry-no-matches')).toBeTruthy();
    expect(container.querySelector('[data-testid^="registry-listing-"]')).toBeNull();

    await type('');
    expect(q('registry-no-matches')).toBeNull();
    expect(row('capitals')).toBeTruthy();
    // Back to folded groups.
    expect(groupToggle('aws')!.getAttribute('aria-expanded')).toBe('false');
    expect(row('aws-one')).toBeNull();
  });
});
