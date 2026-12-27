// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { webcrypto } from 'node:crypto';
import type { ReactElement } from 'react';
import LearnPage, { LessonVideo } from '@/pack/LearnPage';
import PackHome from '@/pack/Home';
import { PackPracticeRunner } from '@/pack/PracticeRunner';
import { ATTEMPTS_KEY, loadAttempts, loadSessions } from '@/lib/storage';
import type { Attempt } from '@/data/types';

// Topics: a concept with questions is a topic, with a lesson page, a
// practice round of its own questions and stars derived from attempts.
// Driven against the demo pack, whose one concept (greenhouse-effect)
// links three planets questions: demo-planets-003, -012 and -013.

let search = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => '/learn/',
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!globalThis.crypto?.randomUUID) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto });
}

const TOPIC = 'greenhouse-effect';
const TOPIC_QUESTIONS = ['demo-planets-003', 'demo-planets-012', 'demo-planets-013'];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  search = '';
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

async function render(el: ReactElement) {
  await act(async () => {
    root = createRoot(container);
    root.render(el);
  });
  await act(async () => {});
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

function byTestId<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return container.querySelector<T>(`[data-testid="${id}"]`);
}

function attempt(questionId: string, isCorrect: boolean): Attempt {
  return {
    id: `attempt-${questionId}`,
    sessionId: 'session-1',
    questionId,
    answeredAt: Date.now(),
    selectedAnswer: 'A',
    isCorrect,
    timeTakenSeconds: 5,
    subject: 'planets',
    topic: questionId,
    difficulty: 1,
  };
}

function seed(attempts: Attempt[]) {
  localStorage.setItem(ATTEMPTS_KEY, JSON.stringify(attempts));
}

describe('Topics page', () => {
  it('lists the pack’s topics under their category, each linking to its lesson', async () => {
    await render(<LearnPage />);
    const tile = byTestId<HTMLAnchorElement>(`topic-${TOPIC}`);
    expect(tile?.getAttribute('href')).toMatch(/^\/learn\/?\?topic=greenhouse-effect$/);
    expect(tile?.textContent).toContain('The greenhouse effect');
    expect(tile?.textContent).toContain('3 questions');
    expect(tile?.querySelector('[data-stars]')?.getAttribute('data-stars')).toBe('0');
    expect(byTestId('topic-stars-total')?.textContent).toContain('0/6');
    expect(byTestId('topic-focus')).toBeNull();
  });

  it('shows the stars earned from stored attempts', async () => {
    seed(TOPIC_QUESTIONS.map((id) => attempt(id, true)));
    await render(<LearnPage />);
    const tile = byTestId(`topic-${TOPIC}`);
    expect(tile?.textContent).toContain('3/3 answered · 100% right');
    expect(tile?.querySelector('[data-stars]')?.getAttribute('data-stars')).toBe('3');
    expect(byTestId('topic-stars-total')?.textContent).toContain('3/6');
  });

  it('leads with a weak spot: answered enough to judge, still under the bar', async () => {
    // The demo topic has three questions — one short of the floor — so it
    // can never be a weak spot, however badly it went.
    seed(TOPIC_QUESTIONS.map((id) => attempt(id, false)));
    await render(<LearnPage />);
    expect(byTestId('topic-focus')).toBeNull();
  });
});

describe('Journey', () => {
  const GIANTS = [
    'demo-planets-002',
    'demo-planets-006',
    'demo-planets-008',
    'demo-planets-009',
    'demo-planets-011',
  ];

  it('tells the category as a story: intro, the first stop open, the next one sealed', async () => {
    await render(<LearnPage />);
    const journey = byTestId('journey-planets');
    expect(journey?.textContent).toContain('Voyage of the Kestrel');
    expect(journey?.textContent).toContain('newest crew member');
    expect(byTestId('journey-count-planets')?.textContent).toBe('0/2 stops');

    const first = byTestId('journey-stop-planets-0');
    expect(first?.getAttribute('data-revealed')).toBe('true');
    expect(first?.textContent).toContain('Something about Venus is holding the heat in');

    const second = byTestId('journey-stop-planets-1');
    expect(second?.getAttribute('data-revealed')).toBe('false');
    expect(second?.textContent).not.toContain('Jupiter fills the window');
    expect(second?.textContent).toContain('Clear stop 1 to read this part of the story.');
    // Guidance, not disabled content: it has to clear 4.5:1 on the page.
    expect(byTestId('journey-sealed-planets-1')?.className).toContain('text-ink-500');
    // The sealed stop's topic is still a link: the story gates nothing.
    expect(
      second?.querySelector('[data-testid="topic-gas-giants"]')?.getAttribute('href'),
    ).toMatch(/topic=gas-giants$/);
    expect(byTestId('journey-ending-planets')).toBeNull();
  });

  it('shows the journey’s illustration, with its description', async () => {
    await render(<LearnPage />);
    const img = byTestId('journey-planets')?.querySelector('img');
    expect(img?.getAttribute('src')).toBe('/pack-assets/kestrel.svg');
    expect(img?.getAttribute('alt')).toBe('A small survey ship flying past planets');
  });

  it('reveals the next passage once a stop is cleared', async () => {
    seed(TOPIC_QUESTIONS.map((id) => attempt(id, true)));
    await render(<LearnPage />);
    expect(byTestId('journey-count-planets')?.textContent).toBe('1/2 stops');
    expect(byTestId('journey-stop-planets-0')?.getAttribute('data-cleared')).toBe('true');
    const second = byTestId('journey-stop-planets-1');
    expect(second?.getAttribute('data-revealed')).toBe('true');
    expect(second?.textContent).toContain('Jupiter fills the window');
  });

  it('ends the story once every stop is cleared', async () => {
    seed([...TOPIC_QUESTIONS, ...GIANTS].map((id) => attempt(id, true)));
    await render(<LearnPage />);
    expect(byTestId('journey-planets')?.getAttribute('data-complete')).toBe('true');
    expect(byTestId('journey-ending-planets')?.textContent).toContain('Survey complete.');
  });

  it('names the stop on the lesson page', async () => {
    search = 'topic=gas-giants';
    await render(<LearnPage />);
    expect(byTestId('lesson-journey-stop')?.textContent).toBe(
      'Voyage of the Kestrel · Stop 2: Among the giants',
    );
  });

  it('lists a five-question topic as a weak spot once it goes badly', async () => {
    seed(GIANTS.map((id) => attempt(id, false)));
    await render(<LearnPage />);
    expect(byTestId('topic-focus')?.querySelector('[data-testid="focus-gas-giants"]')).toBeTruthy();
  });
});

describe('Lesson page', () => {
  it('shows the lesson and reveals the worked example a step at a time', async () => {
    search = `topic=${TOPIC}`;
    await render(<LearnPage />);
    const lesson = byTestId('topic-lesson');
    expect(lesson?.querySelector('h1')?.textContent).toBe('The greenhouse effect');
    expect(lesson?.textContent).toContain('traps the heat trying to escape');
    expect(lesson?.textContent).toContain('Watch out for');

    const example = byTestId('worked-example')!;
    expect(example.querySelectorAll('ol li')).toHaveLength(0);
    expect(byTestId('worked-example-answer')).toBeNull();
    expect(byTestId('worked-example-next')?.textContent).toBe('Show me how');

    await click(byTestId('worked-example-next')!);
    expect(example.querySelectorAll('ol li')).toHaveLength(1);
    await click(byTestId('worked-example-next')!);
    await click(byTestId('worked-example-next')!);
    expect(example.querySelectorAll('ol li')).toHaveLength(3);
    expect(byTestId('worked-example-next')?.textContent).toBe('Show the answer');

    await click(byTestId('worked-example-next')!);
    expect(byTestId('worked-example-answer')?.textContent).toContain('traps the heat');
    expect(byTestId('worked-example-next')).toBeNull();
  });

  it('ends in a practice round of the topic’s own questions', async () => {
    search = `topic=${TOPIC}`;
    await render(<LearnPage />);
    expect(byTestId<HTMLAnchorElement>('topic-practise')?.getAttribute('href')).toMatch(
      /^\/practice\/?\?topic=greenhouse-effect$/,
    );
  });

  it('says so for a topic the pack does not have', async () => {
    search = 'topic=no-such-topic';
    await render(<LearnPage />);
    expect(container.textContent).toContain('That topic isn’t in this pack.');
  });
});

describe('LessonVideo', () => {
  it('plays a YouTube video in place, from the no-cookie host, only once tapped', async () => {
    await render(
      <LessonVideo
        video={{ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'A video', channel: 'A channel' }}
      />,
    );
    // The player is a cross-origin iframe; the test only reads its src.
    (
      window as unknown as { happyDOM: { settings: { disableIframePageLoading: boolean } } }
    ).happyDOM.settings.disableIframePageLoading = true;
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.textContent).toContain('A video');
    expect(container.textContent).toContain('A channel');

    await click(byTestId('lesson-video-play')!);
    const src = container.querySelector('iframe')?.getAttribute('src') ?? '';
    expect(src.startsWith('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')).toBe(true);
  });

  it('links out for any other video URL', async () => {
    await render(<LessonVideo video={{ url: 'https://example.com/lesson.mp4' }} />);
    expect(byTestId('lesson-video-play')).toBeNull();
    const link = container.querySelector('a');
    expect(link?.getAttribute('href')).toBe('https://example.com/lesson.mp4');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toContain('noopener');
  });
});

describe('Home', () => {
  it('offers Learn by topic with the stars so far and the topic to pick up', async () => {
    await render(<PackHome />);
    const card = byTestId<HTMLAnchorElement>('topics-card');
    expect(card?.getAttribute('href')).toMatch(/^\/learn\/?$/);
    expect(card?.textContent).toContain('0/6 stars');
    expect(card?.textContent).toContain('next: The greenhouse effect (Voyage of the Kestrel)');
  });
});

describe('Topic round', () => {
  it('deals only the topic’s questions and shows its stars on the results screen', async () => {
    await render(<PackPracticeRunner topicKey={TOPIC} />);
    const control = (text: string) =>
      Array.from(container.querySelectorAll('button')).find(
        (b) => b.type !== 'button' && (b.textContent ?? '').includes(text),
      );
    for (let i = 0; i < TOPIC_QUESTIONS.length; i++) {
      const option = Array.from(container.querySelectorAll('button')).find(
        (b) => b.type === 'button' && !b.disabled && /^[A-F]/.test((b.textContent ?? '').trim()),
      );
      expect(option, 'expected an answer option to be clickable').toBeTruthy();
      await click(option!);
      await click(control('Check answer')!);
      await click((control('Next question') ?? control('See results'))!);
    }
    const attempts = loadAttempts();
    expect(attempts.map((a) => a.questionId).sort()).toEqual(TOPIC_QUESTIONS);
    // A topic round is a session of the topic's category.
    expect(loadSessions().map((s) => s.subject)).toEqual(['planets']);
    expect(byTestId('topic-result')).not.toBeNull();
    expect(byTestId('back-to-topics')?.getAttribute('href')).toMatch(/^\/learn\/?$/);
  });
});
