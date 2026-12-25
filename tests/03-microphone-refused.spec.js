const { test, expect } = require('@playwright/test');
const { openApp, button, start } = require('./helpers');

test('refusing the microphone is explained, and trying again works', async ({ page }) => {
  await page.addInitScript(() => {
    const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    let asked = 0;
    navigator.mediaDevices.getUserMedia = async (wants) => {
      if (!asked++) throw new DOMException('Permission denied', 'NotAllowedError');
      return ask(wants);
    };
  });
  await openApp(page);
  await button(page, 'Headphones on: try it').click();
  await expect(page.getByRole('alert')).toHaveText('Delay needs your microphone. Allow it for this site in your browser, then try again.');
  await expect(page.getByRole('heading', { name: 'Read this out loud' })).toBeHidden();
  await start(page);
  await button(page, 'Back to start').click();
  await expect(page.getByRole('alert')).toBeHidden();
});
