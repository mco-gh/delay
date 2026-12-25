const { test, expect } = require('@playwright/test');
const { openApp, button, start } = require('./helpers');

test('readings with and without the delay are timed and compared', async ({ page }) => {
  // A clock the test moves by hand.
  await page.clock.install({ time: Date.UTC(2026, 0, 15, 12) });
  await page.clock.pauseAt(Date.UTC(2026, 0, 15, 12, 1));
  await openApp(page);
  await start(page);
  await page.clock.runFor(1000); // nobody starts reading the instant the page opens
  await expect(page.getByText(/^You are always listening to yourself\./)).toBeVisible();

  const times = page.getByRole('list', { name: 'Reading times' }).getByRole('listitem');
  const read = async (seconds) => {
    await button(page, 'Time my reading').click();
    await page.clock.runFor(seconds * 1000);
    await button(page, 'Done').first().click();
  };

  await button(page, 'Time my reading').click();
  await expect(button(page, '400 ms')).toBeDisabled(); // the same delay throughout
  await expect(page.getByRole('slider', { name: 'You hear yourself late by' })).toBeDisabled();
  await page.clock.runFor(12000);
  await button(page, 'Done').click();
  await expect(times).toHaveText(['200 ms12.0 s']);

  await button(page, 'Off').click();
  await read(10);
  await expect(times).toHaveText(['No delay10.0 s', '200 ms12.0 s (20% slower)']);

  await button(page, 'Another text').click(); // times only compare on the same words
  await expect(page.getByText(/^Peter Piper picked/)).toBeVisible();
  await expect(times).toHaveCount(0);
});
