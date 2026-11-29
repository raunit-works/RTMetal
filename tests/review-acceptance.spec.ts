import { expect, test, type Page, type TestInfo } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const HARNESS_PATH = '/dev/reviews-harness';
const SCREENSHOT_DIR = path.join(process.cwd(), 'reports', 'phase-3a-1');

function shell(page: Page) {
  return page.getByTestId('metal-product-shell').getByTestId('reviews-section');
}

async function prepare(page: Page, width: number, height = 900) {
  await page.setViewportSize({ width, height });
  await page.goto(HARNESS_PATH);
  const section = shell(page);
  await expect(section.getByTestId('reviews-loading')).toHaveCount(0);
  return section;
}

async function expectNoOverflow(section: ReturnType<typeof shell>, width: number) {
  const metrics = await section.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }));
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
  expect(metrics.clientWidth).toBeLessThanOrEqual(width + 1);
}

async function capture(page: Page, testInfo: TestInfo, filename: string) {
  await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
  const target = path.join(SCREENSHOT_DIR, filename);
  await page.screenshot({ path: target });
  expect(await fs.stat(target)).toBeTruthy();
}

async function openForm(page: Page) {
  await shell(page).getByTestId('write-review-button').click();
  await expect(page.getByTestId('review-form')).toBeVisible();
}

async function fillValidForm(page: Page) {
  const form = page.getByTestId('review-form');
  await form.getByTestId('review-rating-5').click();
  await form.getByTestId('review-name').fill('Acceptance customer');
  await form.getByTestId('review-content').fill(
    'The handcrafted finish is beautiful and the packaging protected it perfectly.'
  );
}

async function createPhotoFile(name: string, background: { r: number; g: number; b: number }) {
  const buffer = await sharp({
    create: {
      width: 320,
      height: 240,
      channels: 3,
      background,
    },
  })
    .png()
    .toBuffer();
  return { name, mimeType: 'image/png', buffer };
}

test('desktop carousel, modal and empty state are visually accepted', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Runs once in the chromium project.');

  const section = await prepare(page, 1440);
  await expect(section.getByTestId('review-carousel-item')).toHaveCount(3);
  const productShell = page.getByTestId('metal-product-shell');
  await expect(productShell.getByRole('button', { name: 'WhatsApp' })).toBeVisible();
  await expect(productShell.getByRole('button', { name: 'Enquire Now' })).toBeVisible();
  await expect(productShell.getByRole('button', { name: 'Wishlist' })).toBeVisible();
  await expectNoOverflow(section, 1440);
  await capture(page, testInfo, 'desktop-populated-carousel-1440px.png');

  await openForm(page);
  await expect(page.getByTestId('review-sheet-handle')).toBeHidden();
  await capture(page, testInfo, 'desktop-submission-modal-1440px.png');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('review-form-modal')).toHaveCount(0);

  await page.getByTestId('harness-mode-empty').click();
  await expect(section.getByTestId('reviews-empty')).toBeVisible();
  await expect(section.getByTestId('review-summary-text')).toHaveText('No reviews yet');
  await expect(section.getByRole('button', { name: 'Write a Review' })).toHaveCount(1);
  await capture(page, testInfo, 'desktop-empty-state-1440px.png');
});

test('mobile stacked cards and bottom sheet are visually accepted', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Runs once in the chromium project.');

  const section = await prepare(page, 390, 844);
  await expect(section.getByTestId('review-mobile-list')).toBeVisible();
  await expect(section.locator('[aria-label="Customer reviews carousel"]')).toBeHidden();
  await expect(section.getByTestId('review-mobile-list').getByTestId('review-card')).toHaveCount(3);
  await expectNoOverflow(section, 390);
  await capture(page, testInfo, 'mobile-stacked-reviews-390px.png');

  await page.setViewportSize({ width: 320, height: 844 });
  await expectNoOverflow(section, 320);
  await capture(page, testInfo, 'mobile-stacked-reviews-320px.png');

  await page.setViewportSize({ width: 390, height: 844 });
  await openForm(page);
  await expect(page.getByTestId('review-sheet-handle')).toBeVisible();
  await capture(page, testInfo, 'mobile-bottom-sheet-390px.png');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('review-form-modal')).toHaveCount(0);

  await page.getByTestId('harness-mode-empty').click();
  await expect(section.getByTestId('reviews-empty')).toBeVisible();
  await expect(section.getByRole('button', { name: 'Write a Review' })).toHaveCount(1);
  await capture(page, testInfo, 'mobile-empty-state-390px.png');
});

test('tablet review layout stays within the viewport', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Runs once in the chromium project.');

  const section = await prepare(page, 768, 1024);
  await expect(section.locator('[aria-label="Customer reviews carousel"]')).toBeVisible();
  await expect(section.getByTestId('review-mobile-list')).toBeHidden();
  await expectNoOverflow(section, 768);
  await capture(page, testInfo, 'tablet-review-layout-768px.png');
});

test('star selection and emoji panel are visually accepted', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Runs once in the chromium project.');

  await prepare(page, 1024);
  await openForm(page);
  const form = page.getByTestId('review-form');
  await form.getByTestId('review-rating-4').click();
  await expect(form.getByTestId('review-rating-4')).toHaveAttribute('aria-checked', 'true');
  await form.getByTestId('review-emoji-toggle').click();
  await expect(page.getByRole('button', { name: 'Insert 👍' })).toBeVisible();
  await capture(page, testInfo, 'star-selection-emoji-panel-1024px.png');
});

test('photo previews and removal are visually accepted', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Runs once in the chromium project.');

  await prepare(page, 1024);
  await openForm(page);
  const form = page.getByTestId('review-form');
  await form.getByTestId('review-photo-input').setInputFiles([
    await createPhotoFile('first.png', { r: 177, g: 138, b: 83 }),
    await createPhotoFile('second.png', { r: 83, g: 138, b: 177 }),
  ]);
  await expect(form.getByTestId('review-photo-preview')).toHaveCount(2);
  await expect(form.getByTestId('review-photo-count')).toHaveText('2 / 3');
  await capture(page, testInfo, 'photo-previews-removal-1024px.png');
  await form.getByTestId('review-photo-remove').first().click();
  await expect(form.getByTestId('review-photo-preview')).toHaveCount(1);
});

test('validation errors from the mock API are visually accepted', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Runs once in the chromium project.');

  await prepare(page, 1024);
  await page.getByTestId('harness-outcome').selectOption('validation-error');
  await openForm(page);
  await fillValidForm(page);
  await page.getByTestId('review-submit').click();
  await expect(page.getByTestId('review-form').getByText('Please remove unsupported wording.')).toBeVisible();
  await capture(page, testInfo, 'validation-error-state-1024px.png');
});

test('submission success and uncertain states are visually accepted', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Runs once in the chromium project.');

  await prepare(page, 1024);
  await openForm(page);
  await fillValidForm(page);
  await page.getByTestId('review-submit').click();
  await expect(page.getByTestId('reviews-notice')).toContainText('has been published');
  await capture(page, testInfo, 'submission-success-state-1024px.png');

  await page.getByTestId('harness-reset').click();
  await page.getByTestId('harness-outcome').selectOption('uncertain');
  await openForm(page);
  await fillValidForm(page);
  await page.getByTestId('review-submit').click();
  await expect(page.getByTestId('review-submit-error')).toContainText('status is unconfirmed');
  await capture(page, testInfo, 'submission-uncertain-state-1024px.png');
});

test('review photo gallery and unavailable-photo fallback are accessible', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Runs once in the chromium project.');

  const section = await prepare(page, 1024);
  await section.getByTestId('review-photo-thumb').first().click();
  await expect(page.getByTestId('review-photo-gallery')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Customer review photo' })
  ).toBeVisible();
  await capture(page, testInfo, 'photo-gallery-1024px.png');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('review-photo-gallery')).toHaveCount(0);

  await openForm(page);
  await fillValidForm(page);
  await page
    .getByTestId('review-form')
    .getByTestId('review-photo-input')
    .setInputFiles(await createPhotoFile('submitted.png', { r: 120, g: 90, b: 160 }));
  await page.getByTestId('review-submit').click();
  await expect(page.getByTestId('reviews-notice')).toContainText('has been published');
  const submittedThumb = section.getByTestId('review-photo-thumb').first();
  await expect(submittedThumb.getByTestId('review-photo-unavailable')).toBeVisible();
  await capture(page, testInfo, 'photo-unavailable-fallback-1024px.png');
});

test('development mock preview never calls the live review API', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Runs once in the chromium project.');

  let apiCalls = 0;
  await page.route('**/api/reviews*', async (route) => {
    apiCalls += 1;
    await route.abort();
  });

  await prepare(page, 1024);
  await openForm(page);
  await fillValidForm(page);
  await page.getByTestId('review-submit').click();
  await expect(page.getByTestId('reviews-notice')).toContainText('has been published');
  expect(apiCalls).toBe(0);
});
