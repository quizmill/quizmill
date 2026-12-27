import { expect, test } from '@playwright/test';
import { waitForText } from './helpers';

/**
 * The weekly target, end to end: a parent switches it on in Settings,
 * picks a reward, and Home shows this week against it.
 */

const tid = (id: string) => `[data-testid="${id}"]`;

test('a target set in Settings shows on Home, and switching it off removes it', async ({ page }) => {
  page.on('pageerror', (e) => console.error('[pageerror]', e.message));
  await page.goto('/');
  await waitForText(page, 'Solar System Practice');
  await expect(page.locator(tid('weekly-target'))).toHaveCount(0);

  await page.goto('/settings/');
  await page.click(tid('weekly-target-toggle'));
  await expect(page.locator(tid('weekly-target-days'))).toHaveText('4');
  await page.click(tid('weekly-target-fewer'));
  await page.click(tid('weekly-session-20'));
  await expect(page.locator(tid('weekly-session-note'))).toContainText('20 questions in a day');
  await page.locator(tid('weekly-reward-idea')).first().click();
  const reward = await page.locator(tid('weekly-target-reward-input')).inputValue();
  expect(reward.length).toBeGreaterThan(0);

  await page.goto('/');
  const card = page.locator(tid('weekly-target'));
  await expect(card.locator(tid('weekly-target-count'))).toHaveText('0/3 days');
  await expect(card.locator(tid('weekly-target-reward'))).toContainText(reward);
  await expect(card).toHaveAttribute('data-met', 'false');

  await page.goto('/settings/');
  await page.click(tid('weekly-target-toggle'));
  await page.goto('/');
  await waitForText(page, 'Solar System Practice');
  await expect(page.locator(tid('weekly-target'))).toHaveCount(0);
});
