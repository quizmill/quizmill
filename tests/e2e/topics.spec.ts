import { expect, test } from '@playwright/test';
import { clickButtonByText, pickOptionA, readStorage, waitForText } from './helpers';

/**
 * Topics, end to end against the demo pack's one topic (the
 * greenhouse-effect concept and the three planets questions that link
 * it): Home → Topics → the lesson → a round of the topic's own questions
 * → the stars it earned, back on the Topics page.
 */

const ATTEMPTS_KEY = 'quizmill.solar-system-demo.attempts.v1';
const TOPIC = 'greenhouse-effect';
const tid = (id: string) => `[data-testid="${id}"]`;

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => console.error('[pageerror]', e.message));
  await page.goto('/');
});

test('learns a topic: lesson, worked example, a round of its questions, stars', async ({ page }) => {
  await waitForText(page, 'Solar System Practice');
  await expect(page.locator(tid('topics-card'))).toContainText('0/6 stars');
  await page.click(tid('topics-card'));

  await expect(page.locator(tid('topic-stars-total'))).toContainText('0/6');
  // The category is told as a journey: the first stop's passage is open,
  // the second is sealed until the first is cleared.
  await expect(page.locator(tid('journey-count-planets'))).toHaveText('0/2 stops');
  await expect(page.locator(tid('journey-stop-planets-0'))).toHaveAttribute('data-revealed', 'true');
  await expect(page.locator(tid('journey-stop-planets-1'))).toHaveAttribute('data-revealed', 'false');
  const tile = page.locator(tid(`topic-${TOPIC}`));
  await expect(tile).toContainText('3 questions');
  await tile.click();

  // The lesson: the concept in full, the example revealed a step at a time.
  const lesson = page.locator(tid('topic-lesson'));
  await expect(lesson.locator('h1')).toHaveText('The greenhouse effect');
  await expect(page.locator(tid('worked-example-answer'))).toHaveCount(0);
  while ((await page.locator(tid('worked-example-next')).count()) > 0) {
    await page.click(tid('worked-example-next'));
  }
  await expect(page.locator(tid('worked-example-answer'))).toBeVisible();

  // The round deals the topic's three questions and nothing else.
  await page.click(tid('topic-practise'));
  await waitForText(page, /Q\s*1\s*\/\s*3/, 20_000);
  for (let i = 0; i < 3; i++) {
    await pickOptionA(page);
    await clickButtonByText(page, 'Check answer');
    await waitForText(page, /Correct\.|Not quite\./);
    await clickButtonByText(page, i === 2 ? 'See results' : 'Next question');
  }
  await expect(page.locator(tid('topic-result'))).toBeVisible();
  await expect(page.locator(tid('journey-stop-cleared'))).toContainText('Stop 1 of Voyage of the Kestrel is cleared');
  const attempts = (await readStorage<{ questionId: string }[]>(page, ATTEMPTS_KEY)) ?? [];
  expect(attempts.map((a) => a.questionId).sort()).toEqual([
    'demo-planets-003',
    'demo-planets-012',
    'demo-planets-013',
  ]);

  // Back on the Topics page the topic shows what was answered.
  await page.click(tid('back-to-topics'));
  await expect(page.locator(tid(`topic-${TOPIC}`))).toContainText('3/3 answered');
  // ...and the story has moved on.
  await expect(page.locator(tid('journey-count-planets'))).toHaveText('1/2 stops');
  await expect(page.locator(tid('journey-stop-planets-1'))).toContainText('Jupiter fills the window');
});

test('a topic the pack lacks says so, on the lesson and the practice route', async ({ page }) => {
  await page.goto('/learn/?topic=no-such-topic');
  await waitForText(page, 'That topic isn’t in this pack.');
  await page.goto('/practice/?topic=no-such-topic');
  await waitForText(page, 'That topic isn’t in this pack.');
});
