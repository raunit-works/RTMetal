import { expect, test, type Page, type Route } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const HOME_PATH = '/home-decor/ashok-stambh-premium-decorative-showpiece';
const METAL_PATH = '/metal-coating/product/metal-p0026-abstract-continuous-line-wall-sculpture';
const SCREENSHOT_DIR = path.join(process.cwd(), 'reports', 'phase-3a-2');
const PRODUCT_ID = 'e01e4bdc-89a8-46f7-beef-8ab4a3be6779';

type DataMode = 'populated' | 'empty' | 'unavailable' | 'error';
type PostMode = 'success' | 'error' | 'uncertain';

interface PageState {
  dataMode: DataMode;
  postMode: PostMode;
  published: boolean;
  postCalls: number;
}

const review = {
  id: '11111111-1111-4111-8111-111111111111',
  productId: PRODUCT_ID,
  customerName: 'Manual Reviewer',
  rating: 5,
  content: 'The finish and detailing are excellent. The piece arrived safely and looks richer in person.',
  status: 'published',
  createdAt: '2026-11-20T10:00:00.000Z',
  images: [],
};

const reviewList = [
  review,
  { ...review, id: '22222222-2222-4222-8222-222222222222', rating: 4, customerName: 'Second Customer' },
  { ...review, id: '33333333-3333-4333-8333-333333333333', customerName: 'Third Customer' },
];

async function fulfill(route: Route, status: number, body: unknown, headers?: Record<string, string>) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    headers,
    body: JSON.stringify(body),
  });
}

function getDataBody(state: PageState) {
  const list = state.published ? [review] : reviewList;
  const averageRating = Math.round((list.reduce((sum, item) => sum + item.rating, 0) / list.length) * 10) / 10;
  return {
    success: true,
    data: {
      reviews: list,
      totalCount: list.length,
      summary: { averageRating, reviewCount: list.length },
      pagination: { limit: 6, offset: 0, hasMore: false },
    },
  };
}

async function prepare(
  page: Page,
  productPath: string,
  viewport: { width: number; height: number },
  dataMode: DataMode = 'populated',
  postMode: PostMode = 'success'
) {
  const state: PageState = { dataMode, postMode, published: false, postCalls: 0 };
  await page.setViewportSize(viewport);
  await page.route('**/api/reviews*', async (route) => {
    if (route.request().method() === 'GET') {
      if (state.dataMode === 'unavailable') {
        await fulfill(route, 503, {
          success: false,
          message: 'Review service is not configured.',
          code: 'SERVICE_UNAVAILABLE',
        });
        return;
      }
      if (state.dataMode === 'error') {
        await fulfill(route, 500, { success: false, message: 'Unable to fetch reviews.' });
        return;
      }
      const list = state.dataMode === 'empty' ? [] : getDataBody(state).data.reviews;
      await fulfill(route, 200, {
        success: true,
        data: {
          reviews: list,
          totalCount: list.length,
          summary: list.length ? { averageRating: 4.7, reviewCount: list.length } : { averageRating: null, reviewCount: 0 },
          pagination: { limit: 6, offset: 0, hasMore: false },
        },
      });
      return;
    }

    state.postCalls += 1;
    if (state.postMode === 'error') {
      await fulfill(route, 500, { success: false, message: 'Unable to submit review.' });
      return;
    }
    if (state.postMode === 'uncertain') {
      await fulfill(route, 503, {
        success: false,
        message: 'Submission status could not be confirmed.',
        code: 'SUBMISSION_STATUS_UNKNOWN',
        submissionId: 'dev-unknown',
      });
      return;
    }
    state.published = true;
    await fulfill(route, 201, {
      success: true,
      duplicate: false,
      message: 'Review submitted.',
      data: { review },
    });
  });

  await page.goto(productPath, { waitUntil: 'domcontentloaded' });
  const section = page.getByTestId('reviews-section');
  await section.waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="reviews-loading"]') === null);
  await page.waitForTimeout(700);
  return { section, state };
}

async function capture(page: Page, filename: string) {
  await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, filename) });
}

async function photoFile(name: string, background: { r: number; g: number; b: number }) {
  const buffer = await sharp({
    create: { width: 320, height: 240, channels: 3, background },
  })
    .png()
    .toBuffer();
  return { name, mimeType: 'image/png', buffer };
}

async function fillForm(page: Page) {
  const form = page.getByTestId('review-form');
  await form.getByTestId('review-rating-5').click();
  await form.getByTestId('review-name').fill('Real Product QA');
  await form.getByTestId('review-content').fill(
    'The handcrafted finish is beautiful and the packaging protected it perfectly. It looks even better in person.'
  );
  await form.getByTestId('review-emoji-toggle').click();
  await page.getByRole('button', { name: 'Insert 😍' }).click();
  return form;
}

async function geometry(page: Page) {
  await page.evaluate(() => {
    document
      .querySelector('[data-testid="review-form-modal"]')
      ?.getAnimations({ subtree: true })
      .forEach((animation) => animation.finish());
  });
  return page.evaluate(() => {
    const select = (testId: string) => document.querySelector(`[data-testid="${testId}"]`);
    const rect = (element: Element | null) => {
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return {
        top: Math.round(box.top),
        bottom: Math.round(box.bottom),
        left: Math.round(box.left),
        right: Math.round(box.right),
        width: Math.round(box.width),
        height: Math.round(box.height),
      };
    };
    const modal = select('review-form-modal');
    const body = select('review-form-body');
    const footer = select('review-form-footer');
    const header = select('review-modal-header');
    const close = modal?.querySelector(':scope > button');
    const submit = select('review-submit');
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      modal: rect(modal),
      header: rect(header),
      body: rect(body),
      footer: rect(footer),
      submit: rect(submit),
      close: rect(close ?? null),
      closeName: close?.querySelector('.sr-only')?.textContent?.trim() ?? '',
      modalOverflowY: modal ? getComputedStyle(modal).overflowY : '',
      modalScrollTop: modal?.scrollTop ?? 0,
      bodyScrollHeight: body?.scrollHeight ?? 0,
      bodyClientHeight: body?.clientHeight ?? 0,
      bodyScrollTop: body?.scrollTop ?? 0,
      footerInsideBody: Boolean(body && footer && body.contains(footer)),
      bodyOverflowX: body ? getComputedStyle(body).overflowX : '',
      bodyOverflowY: body ? getComputedStyle(body).overflowY : '',
    };
  });
}

async function expectShellIntegrity(page: Page) {
  const metrics = await geometry(page);
  expect(metrics.modal).not.toBeNull();
  expect(metrics.header).not.toBeNull();
  expect(metrics.body).not.toBeNull();
  expect(metrics.footer).not.toBeNull();
  expect(metrics.modal!.bottom).toBeLessThanOrEqual(metrics.viewport.height + 1);
  expect(metrics.header!.top).toBeGreaterThanOrEqual(metrics.modal!.top - 1);
  expect(metrics.body!.height).toBeGreaterThan(120);
  expect(metrics.footer!.bottom).toBeLessThanOrEqual(metrics.modal!.bottom + 1);
  expect(metrics.submit!.bottom).toBeLessThanOrEqual(metrics.modal!.bottom + 1);
  expect(metrics.modalOverflowY).toBe('hidden');
  expect(metrics.modalScrollTop).toBe(0);
  expect(metrics.footerInsideBody).toBe(false);
  expect(metrics.bodyOverflowX).toBe('hidden');
  expect(metrics.bodyOverflowY).toBe('auto');
  expect(metrics.closeName).toBe('Close review form');
  expect(metrics.close!.width).toBeGreaterThanOrEqual(44);
  expect(metrics.close!.height).toBeGreaterThanOrEqual(44);
  expect(metrics.close!.top).toBeGreaterThanOrEqual(metrics.modal!.top);
  expect(metrics.close!.right).toBeLessThanOrEqual(metrics.modal!.right + 1);
  expect(metrics.close!.bottom).toBeLessThanOrEqual(metrics.header!.bottom + 1);
  return metrics;
}

test('desktop product-page spacing, editorial summary and states are corrected', async ({ page }) => {
  const { section } = await prepare(page, HOME_PATH, { width: 1440, height: 900 });
  await section.scrollIntoViewIfNeeded();

  const spacing = await page.evaluate(() => {
    const back = Array.from(document.querySelectorAll('a')).find((item) =>
      item.textContent?.includes('Back to Collection')
    );
    const reviews = document.querySelector('[data-testid="reviews-section"]');
    const container = reviews?.querySelector(':scope > div');
    const backBox = back?.getBoundingClientRect();
    const reviewBox = reviews?.getBoundingClientRect();
    const containerBox = container?.getBoundingClientRect();
    return {
      gap: backBox && reviewBox ? Math.round(reviewBox.top - backBox.bottom) : null,
      sectionLeft: reviewBox ? Math.round(reviewBox.left) : null,
      containerLeft: containerBox ? Math.round(containerBox.left) : null,
      containerRight: containerBox ? Math.round(containerBox.right) : null,
      viewportWidth: window.innerWidth,
    };
  });
  expect(spacing.gap).toBeGreaterThanOrEqual(48);
  expect(spacing.gap).toBeLessThanOrEqual(64);
  expect(spacing.containerLeft).toBeGreaterThanOrEqual(spacing.sectionLeft ?? 0);
  expect(spacing.containerRight).toBeLessThanOrEqual(spacing.viewportWidth);

  await expect(page.getByRole('heading', { name: 'Loved by our customers.' })).toBeVisible();
  await expect(section.getByRole('heading', { name: 'Loved by our customers.' })).toBeVisible();
  await expect(section.getByTestId('review-summary-text')).toHaveText('4.7 out of 5 · 3 reviews');
  await expect(section.getByTestId('review-carousel-item')).toHaveCount(3);

  const alignment = await page.evaluate(() => {
    const center = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return Math.round(box.left + box.width / 2);
    };
    return {
      container: center('[data-testid="reviews-section"] > div'),
      summary: center('[data-testid="review-summary"]'),
      write: center('[data-testid="write-review-button"]'),
      viewport: Math.round(window.innerWidth / 2),
    };
  });
  expect(Math.abs(alignment.summary! - alignment.container!)).toBeLessThanOrEqual(4);
  expect(Math.abs(alignment.write! - alignment.container!)).toBeLessThanOrEqual(4);
  await capture(page, 'desktop-review-section-spacing-1440px.png');
  await capture(page, 'desktop-populated-review-carousel-1440px.png');

  await page.getByTestId('write-review-button').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('review-form-modal')).toHaveCount(0);

  const empty = await prepare(page, HOME_PATH, { width: 1440, height: 900 }, 'empty');
  await expect(empty.section.getByTestId('reviews-empty')).toBeVisible();
  await expect(empty.section.getByTestId('reviews-empty')).toContainText(
    'Share your thoughts and help other customers discover this product.'
  );
  await expect(empty.section.getByRole('heading', { name: 'Customer Reviews' })).toHaveCount(1);
  await expect(empty.section.getByRole('button', { name: 'Write a Review' })).toHaveCount(1);
  await expect(empty.section.getByTestId('review-summary-text')).toHaveText('No reviews yet');
  await expect(empty.section.getByTestId('review-rating-stars').first()).toHaveAttribute(
    'aria-label',
    'No reviews yet'
  );
  await capture(page, 'desktop-confirmed-empty-state-1440px.png');

  const unavailable = await prepare(page, HOME_PATH, { width: 1440, height: 900 }, 'unavailable');
  await expect(unavailable.section.getByTestId('reviews-unavailable')).toContainText(
    'Customer reviews will be available soon.'
  );
  await expect(unavailable.section.getByTestId('write-review-button')).toHaveCount(0);
  await expect(unavailable.section.getByText('Rating unavailable')).toHaveCount(0);
  await expect(unavailable.section.getByText('Reviews are temporarily unavailable.')).toHaveCount(0);

  const failed = await prepare(page, HOME_PATH, { width: 1440, height: 900 }, 'error');
  await expect(failed.section.getByTestId('reviews-error')).toContainText(
    'Reviews could not be loaded. Please try again.'
  );
  await expect(failed.section.getByRole('button', { name: 'Refresh reviews' })).toBeVisible();
  await expect(failed.section.getByTestId('reviews-empty')).toHaveCount(0);
  await expect(failed.section.getByTestId('review-summary-text')).toHaveCount(0);
});

test('desktop modal has fixed header, scrollable body and dedicated footer through photo and error states', async ({ page }) => {
  const { section, state } = await prepare(page, HOME_PATH, { width: 1440, height: 900 }, 'empty', 'error');
  await section.getByTestId('write-review-button').click();
  let metrics = await expectShellIntegrity(page);
  await capture(page, 'desktop-modal-initial-1440px.png');

  const form = await fillForm(page);
  await form.getByTestId('review-photo-input').setInputFiles(
    await photoFile('one.png', { r: 177, g: 138, b: 83 })
  );
  await expect(form.getByTestId('review-photo-preview')).toHaveCount(1);
  metrics = await expectShellIntegrity(page);
  await capture(page, 'desktop-modal-one-photo-1440px.png');

  await form.getByTestId('review-photo-input').setInputFiles([
    await photoFile('two.png', { r: 83, g: 138, b: 177 }),
    await photoFile('three.png', { r: 177, g: 83, b: 138 }),
  ]);
  await expect(form.getByTestId('review-photo-preview')).toHaveCount(3);
  metrics = await expectShellIntegrity(page);
  await capture(page, 'desktop-modal-three-photos-1440px.png');

  await form.getByTestId('review-photo-remove').first().click();
  await expect(form.getByTestId('review-photo-preview')).toHaveCount(2);

  const beforeScrollHeaderTop = metrics.header!.top;
  await page.evaluate(() => {
    const body = document.querySelector('[data-testid="review-form-body"]');
    if (body instanceof HTMLElement) body.scrollTop = body.scrollHeight;
  });
  await expect(form.getByTestId('review-submit')).toBeInViewport();
  metrics = await expectShellIntegrity(page);
  expect(metrics.header!.top).toBe(beforeScrollHeaderTop);
  expect(metrics.bodyScrollTop).toBeGreaterThan(0);
  await capture(page, 'desktop-modal-scrolled-footer-1440px.png');

  await form.getByTestId('review-submit').click();
  await expect(page.getByTestId('review-submit-error')).toContainText('could not submit your review');
  await expect(page.getByTestId('review-submit')).toHaveText('Try again');
  await expect(page.getByRole('button', { name: 'Try again safely' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Publish my review' })).toHaveCount(0);
  metrics = await expectShellIntegrity(page);
  await capture(page, 'desktop-submission-error-retry-1440px.png');
  expect(state.postCalls).toBe(1);

  const close = page.getByRole('button', { name: 'Close review form' });
  await expect(close).toBeVisible();
  await close.click();
  await expect(page.getByTestId('review-form-modal')).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        () => document.body.style.overflow !== 'hidden' && getComputedStyle(document.body).overflowY !== 'hidden'
      )
    )
    .toBe(true);
});

test('mobile bottom sheet stays anchored with visible close and reachable footer', async ({ page }) => {
  const viewports = [
    { width: 320, height: 568 },
    { width: 375, height: 667 },
    { width: 390, height: 844 },
    { width: 414, height: 896 },
    { width: 483, height: 655 },
  ];

  for (const viewport of viewports) {
    const { section } = await prepare(page, HOME_PATH, viewport, 'empty');
    const backLink = page.locator('a', { hasText: 'Back to Collection' }).first();
    await backLink.scrollIntoViewIfNeeded();
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const back = Array.from(document.querySelectorAll('a')).find((item) =>
            item.textContent?.includes('Back to Collection')
          );
          const reviews = document.querySelector('[data-testid="reviews-section"]');
          const backBox = back?.getBoundingClientRect();
          const reviewBox = reviews?.getBoundingClientRect();
          if (!backBox || !reviewBox) return null;
          let el = back?.parentElement as HTMLElement | null;
          while (el) {
            const style = getComputedStyle(el);
            if (style.transform && style.transform !== 'none') return null;
            el = el.parentElement;
          }
          return Math.round(reviewBox.top - backBox.bottom);
        })
      , { timeout: 5000 })
      .toBeGreaterThanOrEqual(24);
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const back = Array.from(document.querySelectorAll('a')).find((item) =>
            item.textContent?.includes('Back to Collection')
          );
          const reviews = document.querySelector('[data-testid="reviews-section"]');
          const backBox = back?.getBoundingClientRect();
          const reviewBox = reviews?.getBoundingClientRect();
          if (!backBox || !reviewBox) return null;
          let el = back?.parentElement as HTMLElement | null;
          while (el) {
            const style = getComputedStyle(el);
            if (style.transform && style.transform !== 'none') return null;
            el = el.parentElement;
          }
          return Math.round(reviewBox.top - backBox.bottom);
        })
      , { timeout: 5000 })
      .toBeLessThanOrEqual(32);
    const spacing = await page.evaluate(() => {
      const back = Array.from(document.querySelectorAll('a')).find((item) =>
        item.textContent?.includes('Back to Collection')
      );
      const reviews = document.querySelector('[data-testid="reviews-section"]');
      const backBox = back?.getBoundingClientRect();
      const reviewBox = reviews?.getBoundingClientRect();
      return backBox && reviewBox ? Math.round(reviewBox.top - backBox.bottom) : null;
    });

    await section.getByTestId('write-review-button').click();
    const metrics = await expectShellIntegrity(page);
    expect(metrics.modal!.bottom).toBeGreaterThanOrEqual(viewport.height - 1);
    expect(metrics.modal!.top).toBeGreaterThanOrEqual(0);
    await expect(page.getByTestId('review-sheet-handle')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close review form' })).toBeVisible();

    if (viewport.width === 390) {
      await capture(page, 'mobile-review-section-390px.png');
      await capture(page, 'mobile-bottom-sheet-close-390px.png');
    }

    const form = await fillForm(page);
    await form.getByTestId('review-photo-input').setInputFiles(
      await photoFile('mobile.png', { r: 83, g: 138, b: 177 })
    );
    await expect(form.getByTestId('review-photo-preview')).toHaveCount(1);
    const photoMetrics = await expectShellIntegrity(page);
    expect(photoMetrics.modal!.bottom).toBeGreaterThanOrEqual(viewport.height - 1);
    if (viewport.width === 390) await capture(page, 'mobile-bottom-sheet-photo-390px.png');

    const beforeScrollHeaderTop = photoMetrics.header!.top;
    await page.evaluate(() => {
      const body = document.querySelector('[data-testid="review-form-body"]');
      if (body instanceof HTMLElement) body.scrollTop = body.scrollHeight;
    });
    await expect(form.getByTestId('review-submit')).toBeInViewport();
    const footerMetrics = await expectShellIntegrity(page);
    expect(footerMetrics.header!.top).toBe(beforeScrollHeaderTop);
    expect(footerMetrics.bodyScrollTop).toBeGreaterThan(0);
    if (viewport.width === 390) await capture(page, 'mobile-bottom-sheet-footer-390px.png');

    await page.setViewportSize({ width: viewport.width, height: viewport.height - 60 });
    await expect(form.getByTestId('review-content')).toHaveValue(
      /The handcrafted finish is beautiful/
    );
    await expect(form.getByTestId('review-photo-preview')).toHaveCount(1);
    await expectShellIntegrity(page);

    await page.getByRole('button', { name: 'Close review form' }).click();
    await expect(page.getByTestId('review-form-modal')).toHaveCount(0);
  }
});

test('mobile error state at 483px and tablet form stay usable', async ({ page }) => {
  const { section, state } = await prepare(page, HOME_PATH, { width: 483, height: 655 }, 'empty', 'error');
  await section.getByTestId('write-review-button').click();
  const form = await fillForm(page);
  await form.getByTestId('review-submit').click();
  await expect(page.getByTestId('review-submit-error')).toContainText('could not submit your review');
  await expect(page.getByTestId('review-submit')).toHaveText('Try again');
  await expectShellIntegrity(page);
  await capture(page, 'mobile-error-state-483x655.png');
  expect(state.postCalls).toBe(1);
  await page.getByRole('button', { name: 'Close review form' }).click();

  const tablet = await prepare(page, METAL_PATH, { width: 768, height: 1024 }, 'populated');
  await capture(page, 'tablet-review-form-768px.png');
  await tablet.section.getByTestId('write-review-button').click();
  await expectShellIntegrity(page);
  await expect(page.getByRole('button', { name: 'Close review form' })).toBeVisible();
});

test('both real product pages work with and without selected variants', async ({ page }) => {
  await prepare(page, HOME_PATH, { width: 1440, height: 900 }, 'populated');
  await capture(page, 'home-decor-product-page-1440px.png');
  await expect(page.getByRole('radiogroup', { name: 'Select a finish' })).toBeVisible();
  await page.getByRole('radiogroup', { name: 'Select a finish' }).getByRole('radio').first().click();
  await expect(page.getByTestId('reviews-section')).toBeVisible();
  await capture(page, 'home-decor-variant-selected-1440px.png');

  const metal = await prepare(page, METAL_PATH, { width: 1440, height: 900 }, 'populated');
  await expect(metal.section.getByTestId('review-carousel-item')).toHaveCount(3);
  await capture(page, 'metal-product-page-1440px.png');

  const success = await prepare(page, METAL_PATH, { width: 1440, height: 900 }, 'empty', 'success');
  await success.section.getByTestId('write-review-button').click();
  const form = await fillForm(page);
  await form.getByTestId('review-submit').click();
  await expect(page.getByTestId('reviews-notice')).toContainText('has been published');
  expect(success.state.postCalls).toBe(1);
  expect(success.state.published).toBe(true);
});
