import { expect, test } from '@playwright/test';

const tid = (id: string) => `[data-testid="${id}"]`;

/**
 * What a learner sees before the app's scripts have loaded and run: the
 * prerendered HTML and the inline bootstraps, nothing else. On a phone
 * with a large pack that window is seconds long.
 */

test.describe('before the app has loaded', () => {
  test('no page prerenders to an empty screen', async ({ request, baseURL }) => {
    for (const path of ['/learn/', '/paper/']) {
      const html = await (await request.get(`${baseURL}${path}`)).text();
      expect(html, path).toContain('data-testid="page-loading"');
    }
  });

  test('a tapped link shows the page is on its way, with no app code running', async ({
    page,
  }) => {
    // No scripts at all: the page stays exactly as prerendered, so only
    // the inline bootstrap can answer the tap.
    await page.route('**/_next/static/chunks/**', (route) => route.abort());
    // Hold the browser on this page so the mark can be read: a real tap
    // here would replace the document.
    await page.addInitScript(() => {
      document.addEventListener('click', (e) => e.preventDefault());
    });

    await page.goto('/');
    const html = page.locator('html');
    await expect(html).not.toHaveAttribute('data-nav-pending', '');

    const card = page.locator(tid('topics-card'));
    await card.click();
    await expect(html).toHaveAttribute('data-nav-pending', '');
    await expect(card).toHaveAttribute('data-nav-target', '');
  });

  test('the page it lands on shows an outline until the app runs', async ({ page }) => {
    await page.route('**/_next/static/chunks/**', (route) => route.abort());
    await page.goto('/learn/');
    await expect(page.locator(tid('page-loading'))).toBeVisible();
    await expect(page.locator('html')).not.toHaveAttribute('data-nav-pending', '');
  });

  test('the mark is gone once the app has changed page', async ({ page }) => {
    await page.goto('/');
    await page.locator(tid('topics-card')).click();
    await expect(page.locator(tid('topic-list'))).toBeVisible();
    await expect(page.locator('html')).not.toHaveAttribute('data-nav-pending', '');
  });
});
