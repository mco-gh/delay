const { test, expect } = require('@playwright/test');
const { openApp, button, start } = require('./helpers');

test('the page and the text to read change language', async ({ page }) => {
  await openApp(page);
  await start(page);
  await button(page, 'Settings').click();
  await page.getByLabel('Language').selectOption('Français');
  await page.getByRole('dialog').getByRole('button', { name: 'Terminé' }).click();
  await expect(page.getByText(/^Vous vous écoutez sans cesse\./)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retour à l’accueil' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: /^J’ai mon casque/ })).toBeVisible();
});
