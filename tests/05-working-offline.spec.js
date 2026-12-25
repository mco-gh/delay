const { test, expect } = require('@playwright/test');
const { openApp, button, start, loudness } = require('./helpers');

test.use({ serviceWorkers: 'allow' });

test('after one visit it opens and works without a network', async ({ page, context }) => {
  await openApp(page);
  await page.evaluate(() => navigator.serviceWorker.ready); // the offline copy is saved
  await context.setOffline(true);
  await page.reload();
  await start(page);
  await expect.poll(() => loudness(page)).toBeGreaterThan(0.01);
  await button(page, 'Settings').click(); // a language never used before works too
  await page.getByLabel('Language').selectOption('Français');
  await expect(page.getByText(/^Vous vous écoutez sans cesse\./)).toBeVisible();
});
