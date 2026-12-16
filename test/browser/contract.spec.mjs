import { expect, test } from '@playwright/test';

test('finds a clause through filters and submits a permitted review', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByText('6 agreements found')).toBeVisible();
  await page.getByLabel('Keyword').fill('breach notices');
  await page.getByLabel('Agreement type').selectOption('DPA');
  await page.getByRole('combobox', { name: 'Review status', exact: true }).selectOption('PENDING');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByText('1 agreement found')).toBeVisible();
  await page.getByRole('button', { name: /Northstar Data Processing Addendum/ }).click();
  await expect(page.getByText(/The processor must submit breach notices/)).toBeVisible();
  await page.getByLabel('Set review status').selectOption('APPROVED');
  await expect(page.getByRole('button', { name: 'Save review' })).toBeDisabled();
  await page.getByLabel('Demo reviewer key').fill('incorrect-demo-key');
  await page.getByRole('button', { name: 'Save review' }).click();
  await expect(page.getByRole('alert')).toHaveText('A valid demo reviewer key is required to change review status.');
  await page.getByLabel('Demo reviewer key').fill('playwright-local-review');
  await page.getByRole('button', { name: 'Save review' }).click();
  await expect(page.getByText('Review saved: Approved.')).toBeVisible();
  await expect(page.getByText('0 agreements found')).toBeVisible();
  await page.getByRole('combobox', { name: 'Review status', exact: true }).selectOption('APPROVED');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByRole('button', { name: /Northstar Data Processing Addendum.*Approved/ })).toBeVisible();
  expect(errors).toEqual([]);
});
