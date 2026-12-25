const { test, expect } = require('@playwright/test');
const { openApp, button, start, setLevel, loudness, lateness } = require('./helpers');

const expectLate = (page, ms) => expect.poll(async () => {
  const late = await lateness(page);
  return late !== null && Math.abs(late - ms) < 30;
}, { message: `the voice should be ${ms} ms late`, timeout: 15000, intervals: [70] }).toBe(true);

test('your voice comes back late by the time you choose', async ({ page }) => {
  await openApp(page);
  await start(page);
  await setLevel(page, 'Background noise', 0);
  await expect(button(page, '200 ms')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('The danger zone.')).toBeVisible();
  await expectLate(page, 200);

  await button(page, '400 ms').click();
  await expect(page.getByText('The danger zone.')).toBeHidden();
  await expectLate(page, 400);

  await button(page, 'Off').click();
  await expect(page.getByText('You hear yourself the normal way.')).toBeVisible();
  await expect.poll(() => loudness(page), { timeout: 10000 }).toBeLessThan(0.001);
});

test('noise covers your real voice, and going back turns everything off', async ({ page }) => {
  await openApp(page);
  await start(page);
  await setLevel(page, 'Your late voice', 0.5);
  await setLevel(page, 'Background noise', 100);
  await expect.poll(() => loudness(page)).toBeGreaterThan(0.1);
  await button(page, 'Back to start').click();
  await expect(button(page, 'Headphones on: try it')).toBeVisible();
  await expect.poll(() => loudness(page)).toBe(0);

  // The levels are kept for next time; the delay always starts at 200 ms.
  await page.reload();
  await start(page);
  await expect(page.getByRole('slider', { name: 'Background noise' })).toHaveValue('100');
  await expect(page.getByRole('slider', { name: 'Your late voice' })).toHaveValue('0.5');
});
