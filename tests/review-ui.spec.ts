import { expect, test, type Route } from '@playwright/test';
import sharp from 'sharp';

import {
  REVIEW_CLIENT_LIMITS,
  countCodePoints,
  createSubmissionKey,
  getPhotoBudgetBytes,
  isHighEntropySubmissionKey,
  validateReviewForm,
  type ReviewUiReview,
  type ReviewUiSummary,
} from '@/lib/review/client-contract';
import {
  MAX_REVIEW_REQUEST_BYTES,
  validateReviewInput,
} from '@/lib/review/validation';
import {
  REVIEW_PHOTO_MAX_COUNT,
  REVIEW_PHOTO_MAX_DIMENSION,
  REVIEW_PHOTO_MAX_OUTPUT_BYTES,
  REVIEW_PHOTO_MAX_SOURCE_BYTES,
} from '@/lib/review/image-processing';

const METAL_PRODUCT_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const HOME_PRODUCT_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const HARNESS_PATH = '/dev/reviews-harness?source=route';
const REVIEW_ID = '22222222-2222-4222-8222-222222222222';

function makeReview(overrides: Partial<ReviewUiReview> = {}): ReviewUiReview {
  return {
    id: REVIEW_ID,
    productId: METAL_PRODUCT_ID,
    customerName: 'A customer',
    rating: 5,
    content: 'Beautiful craftsmanship and a warm finish that looks excellent in our living room.',
    status: 'published',
    createdAt: '2026-11-20T10:00:00.000Z',
    images: [],
    ...overrides,
  };
}

function buildGetData(
  reviews: ReviewUiReview[],
  options: {
    totalCount?: number;
    summary?: ReviewUiSummary;
    hasMore?: boolean;
    offset?: number;
    limit?: number;
  } = {}
) {
  const averageRating = reviews.length
    ? Math.round((reviews.reduce((sum, item) => sum + item.rating, 0) / reviews.length) * 10) / 10
    : null;
  return {
    success: true,
    data: {
      reviews,
      totalCount: options.totalCount ?? reviews.length,
      summary: options.summary ?? { averageRating, reviewCount: reviews.length },
      pagination: {
        limit: options.limit ?? 6,
        offset: options.offset ?? 0,
        hasMore: options.hasMore ?? false,
      },
    },
  };
}

async function fulfillJson(
  route: Route,
  status: number,
  body: unknown,
  headers?: Record<string, string>
) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    headers,
    body: JSON.stringify(body),
  });
}

async function installGetRoute(
  page: import('@playwright/test').Page,
  handler: (route: Route, url: URL) => Promise<void> | void
) {
  await page.route(
    (url) => url.pathname === '/api/reviews' && Boolean(url.search),
    (route) => handler(route, new URL(route.request().url()))
  );
}

async function installPostRoute(
  page: import('@playwright/test').Page,
  handler: (route: Route, submissionKey: string) => Promise<void> | void
) {
  await page.route(
    (url) => url.pathname === '/api/reviews' && !url.search,
    async (route) => {
      const body = (route.request().postDataBuffer() ?? Buffer.alloc(0)).toString('utf8');
      const match = body.match(/name="submissionKey"\r?\n\r?\n([A-Za-z0-9_-]{43,128})/);
      await handler(route, match?.[1] ?? '');
    }
  );
}

function shell(page: import('@playwright/test').Page, testId: string) {
  return page.getByTestId(testId).getByTestId('reviews-section');
}

async function openForm(page: import('@playwright/test').Page, testId: string) {
  await expect(page.getByTestId(testId).getByTestId('reviews-loading')).toHaveCount(0);
  await page.getByTestId(testId).getByTestId('write-review-button').click();
  await expect(page.getByTestId('review-form')).toBeVisible();
}

async function fillValidForm(page: import('@playwright/test').Page) {
  const form = page.getByTestId('review-form');
  await form.getByTestId('review-rating-5').click();
  await form.getByTestId('review-name').fill('A happy customer');
  await form.getByTestId('review-content').fill(
    'The finish is excellent and the product arrived safely. Very happy with this purchase.'
  );
}

async function createPhotoFile(
  name: string,
  background: { r: number; g: number; b: number } = { r: 177, g: 138, b: 83 }
) {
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

function successPostBody(overrides: Record<string, unknown> = {}) {
  return {
    success: true,
    duplicate: false,
    message: 'Review submitted successfully.',
    data: {
      review: {
        id: REVIEW_ID,
        productId: METAL_PRODUCT_ID,
        customerName: 'A happy customer',
        rating: 5,
        content: 'The finish is excellent and the product arrived safely. Very happy with this purchase.',
        status: 'published',
        productNameSnapshot: null,
        productSlugSnapshot: null,
        createdAt: '2026-11-24T10:00:00.000Z',
        images: [],
      },
    },
    ...overrides,
  };
}

test('client review contract matches the final backend validation contract', () => {
  expect(REVIEW_CLIENT_LIMITS.maxRequestBytes).toBe(MAX_REVIEW_REQUEST_BYTES);
  expect(REVIEW_CLIENT_LIMITS.maxPhotos).toBe(REVIEW_PHOTO_MAX_COUNT);
  expect(REVIEW_CLIENT_LIMITS.maxSourcePhotoBytes).toBe(REVIEW_PHOTO_MAX_SOURCE_BYTES);
  expect(REVIEW_CLIENT_LIMITS.maxOutputPhotoBytes).toBe(REVIEW_PHOTO_MAX_OUTPUT_BYTES);
  expect(REVIEW_CLIENT_LIMITS.maxPhotoDimension).toBe(REVIEW_PHOTO_MAX_DIMENSION);

  const key = createSubmissionKey();
  expect(key).toMatch(REVIEW_CLIENT_LIMITS.submissionKeyRegex);
  expect(isHighEntropySubmissionKey(key)).toBe(true);
  expect(isHighEntropySubmissionKey('550e8400-e29b-41d4-a716-446655440000')).toBe(false);

  const backendResult = validateReviewInput({
    productId: METAL_PRODUCT_ID,
    rating: 5,
    content: 'This is a genuinely useful review of the product.',
    customerName: '',
    submissionKey: key,
    website: '',
  });
  expect(backendResult.errors).toEqual([]);

  expect(
    validateReviewForm({
      rating: 5,
      customerName: '',
      content: 'This is a genuinely useful review of the product.',
      totalPhotoBytes: getPhotoBudgetBytes() + 1,
    }).photos
  ).toBeDefined();
  expect(countCodePoints('शिल्प 😀')).toBe(7);
});

test('zero-review state never shows a fabricated rating', async ({ page }) => {
  await installGetRoute(page, (route) => fulfillJson(route, 200, buildGetData([])));
  await page.goto(HARNESS_PATH);

  const section = shell(page, 'metal-product-shell');
  await expect(section.getByTestId('reviews-empty')).toBeVisible();
  await expect(section.getByTestId('review-summary-text')).toHaveText('No reviews yet');
  await expect(section.getByTestId('review-rating-stars').first()).toHaveAttribute(
    'aria-label',
    'No reviews yet'
  );
  await expect(section.getByTestId('review-card')).toHaveCount(0);
  await expect(section.getByTestId('review-carousel-prev')).toHaveCount(0);
});

test('unactivated review system does not claim zero reviews', async ({ page }) => {
  await installGetRoute(page, (route) =>
    fulfillJson(route, 503, {
      success: false,
      message: 'Review system is not yet available.',
      code: 'SCHEMA_NOT_READY',
    })
  );
  await page.goto(HARNESS_PATH);

  const section = shell(page, 'metal-product-shell');
  await expect(section.getByTestId('reviews-unavailable')).toContainText(
    'Customer reviews will be available soon.'
  );
  await expect(section.getByTestId('review-summary-text')).toHaveCount(0);
  await expect(section.getByTestId('reviews-empty')).toHaveCount(0);
  await expect(section.getByTestId('write-review-button')).toHaveCount(0);
});

test('loading state shows skeletons without blocking the shell', async ({ page }) => {
  await installGetRoute(page, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await fulfillJson(route, 200, buildGetData([]));
  });
  await page.goto(HARNESS_PATH);

  const section = shell(page, 'metal-product-shell');
  await expect(section.getByTestId('reviews-loading')).toBeVisible();
  await expect(page.getByTestId('metal-product-shell').getByRole('button', { name: 'WhatsApp' })).toBeEnabled();
  await expect(section.getByTestId('reviews-empty')).toBeVisible();
});

test('desktop carousel shows real summary, arrows, pagination and keyboard navigation', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  const reviews = Array.from({ length: 5 }, (_, index) =>
    makeReview({ id: `review-${index}`, rating: index === 4 ? 4 : 5 })
  );
  await installGetRoute(page, (route) =>
    fulfillJson(
      route,
      200,
      buildGetData(reviews, {
        summary: { averageRating: 4.8, reviewCount: 5 },
        totalCount: 5,
        hasMore: true,
      })
    )
  );
  await page.goto(HARNESS_PATH);

  const section = shell(page, 'metal-product-shell');
  await expect(section.getByTestId('review-summary-text')).toHaveText('4.8 out of 5 · 5 reviews');
  const carousel = section.locator('[aria-label="Customer reviews carousel"]');
  await expect(carousel).toBeVisible();
  await expect(section.getByTestId('review-carousel-item')).toHaveCount(5);
  await expect(section.getByTestId('review-carousel-next')).toBeEnabled();

  await section.getByTestId('review-carousel-next').click();
  await expect(section.getByRole('button', { name: 'Go to review page 2' })).toHaveAttribute(
    'aria-current',
    'true'
  );

  await carousel.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(section.getByRole('button', { name: 'Go to review page 1' })).toHaveAttribute(
    'aria-current',
    'true'
  );
});

test('load more appends additional reviews from the same API', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  const reviews = Array.from({ length: 8 }, (_, index) =>
    makeReview({ id: `review-${index}`, customerName: `Customer ${index + 1}` })
  );
  await installGetRoute(page, (route, url) => {
    const offset = Number(url.searchParams.get('offset') ?? '0');
    const pageReviews = reviews.slice(offset, offset + 6);
    void fulfillJson(
      route,
      200,
      buildGetData(pageReviews, {
        totalCount: 8,
        summary: { averageRating: 4.9, reviewCount: 8 },
        hasMore: offset + pageReviews.length < 8,
        offset,
      })
    );
  });
  await page.goto(HARNESS_PATH);

  const section = shell(page, 'metal-product-shell');
  await expect(section.getByTestId('review-carousel-item')).toHaveCount(6);
  await section.getByTestId('reviews-load-more').click();
  await expect(section.getByTestId('review-carousel-item')).toHaveCount(8);
  await expect(section.getByTestId('review-summary-text')).toHaveText('4.9 out of 5 · 8 reviews');
});

test('desktop modal validates required fields and closes with Escape', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await installGetRoute(page, (route) => fulfillJson(route, 200, buildGetData([])));
  await page.goto(HARNESS_PATH);
  await openForm(page, 'metal-product-shell');

  const form = page.getByTestId('review-form');
  await expect(form.getByTestId('review-submit')).toBeDisabled();

  await form.getByTestId('review-rating-4').click();
  await form.getByTestId('review-content').fill('123456789');
  await expect(form.getByTestId('review-content-counter')).toHaveText('9 / 2000');
  await expect(form.getByTestId('review-submit')).toBeDisabled();

  await form.getByTestId('review-content').fill('A detailed and genuinely helpful review.');
  await expect(form.getByTestId('review-submit')).toBeEnabled();

  const box = await page.getByTestId('review-form-modal').boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeLessThanOrEqual(560);
  expect(box!.height).toBeLessThanOrEqual(760);

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('review-form')).toHaveCount(0);
});

test('mobile bottom sheet is anchored, touch-friendly and keyboard accessible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installGetRoute(page, (route) =>
    fulfillJson(route, 200, buildGetData([makeReview()], { summary: { averageRating: 5, reviewCount: 1 } }))
  );
  await page.goto(HARNESS_PATH);
  await openForm(page, 'metal-product-shell');

  const modal = page.getByTestId('review-form-modal');
  await expect(page.getByTestId('review-sheet-handle')).toBeVisible();
  await modal.evaluate((element) => {
    element.getAnimations({ subtree: true }).forEach((animation) => animation.finish());
  });
  const box = await modal.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(362);
  expect(box!.width).toBeLessThanOrEqual(390);
  expect(box!.y + box!.height).toBeGreaterThanOrEqual(816);

  const form = page.getByTestId('review-form');
  await form.getByTestId('review-rating-1').focus();
  await page.keyboard.press('ArrowRight');
  await expect(form.getByTestId('review-rating-2')).toHaveAttribute('aria-checked', 'true');

  await form.getByTestId('review-content').fill('A useful review with enough detail.');
  const submitBox = await form.getByTestId('review-submit').boundingBox();
  expect(submitBox!.height).toBeGreaterThanOrEqual(44);

  await page.getByRole('button', { name: 'Close review form' }).click();
  await expect(page.getByTestId('review-form')).toHaveCount(0);
});

test('emoji picker inserts at the current cursor without clearing content', async ({ page }) => {
  await installGetRoute(page, (route) => fulfillJson(route, 200, buildGetData([])));
  await page.goto(HARNESS_PATH);
  await openForm(page, 'metal-product-shell');

  const form = page.getByTestId('review-form');
  const textarea = form.getByTestId('review-content');
  await textarea.fill('Beautiful शिल्प 😀');
  await textarea.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(5, 5));
  await form.getByTestId('review-emoji-toggle').click();
  await page.getByRole('button', { name: 'Insert 👍' }).click();
  await expect(textarea).toHaveValue('Beaut👍iful शिल्प 😀');
});

test('photo selection compresses, previews, removes and enforces the three-photo limit', async ({ page }) => {
  await installGetRoute(page, (route) => fulfillJson(route, 200, buildGetData([])));
  await page.goto(HARNESS_PATH);
  await openForm(page, 'metal-product-shell');

  const form = page.getByTestId('review-form');
  await form.getByTestId('review-photo-input').setInputFiles(
    await createPhotoFile('photo-one.png')
  );
  await expect(form.getByTestId('review-photo-preview')).toHaveCount(1);
  await expect(form.getByTestId('review-photo-count')).toHaveText('1 / 3');
  await expect(form.getByTestId('review-photo-status')).toContainText('ready');

  await form.getByTestId('review-photo-remove').click();
  await expect(form.getByTestId('review-photo-preview')).toHaveCount(0);

  await form.getByTestId('review-photo-input').setInputFiles([
    await createPhotoFile('a.png'),
    await createPhotoFile('b.png'),
    await createPhotoFile('c.png'),
    await createPhotoFile('d.png'),
  ]);
  await expect(form.getByRole('alert').filter({ hasText: 'up to 3 photos' })).toBeVisible();
});

test('successful mocked submission publishes immediately and refreshes the summary', async ({ page }) => {
  let published = false;
  const submittedKeys: string[] = [];
  await installGetRoute(page, (route) => {
    const nextReview = makeReview({
      content: 'The finish is excellent and the product arrived safely. Very happy with this purchase.',
      customerName: 'A happy customer',
      rating: 5,
    });
    void fulfillJson(
      route,
      200,
      buildGetData(published ? [nextReview] : [], {
        totalCount: published ? 1 : 0,
        summary: published ? { averageRating: 5, reviewCount: 1 } : { averageRating: null, reviewCount: 0 },
      })
    );
  });
  await installPostRoute(page, async (route, key) => {
    submittedKeys.push(key);
    published = true;
    await fulfillJson(route, 201, successPostBody());
  });

  await page.goto(HARNESS_PATH);
  await openForm(page, 'metal-product-shell');
  await fillValidForm(page);
  await page.getByTestId('review-submit').click();

  await expect(page.getByTestId('reviews-notice')).toContainText('has been published');
  const section = shell(page, 'metal-product-shell');
  await expect(section.getByTestId('review-summary-text')).toHaveText('5.0 out of 5 · 1 review');
  // Single-review layout renders a centered card (no carousel); assert no duplicate visible review cards.
  await expect(section.locator('[data-testid="review-card"]:visible')).toHaveCount(1);
  await expect(section.getByTestId('review-carousel-item')).toHaveCount(0);
  expect(submittedKeys).toHaveLength(1);
  expect(isHighEntropySubmissionKey(submittedKeys[0])).toBe(true);
});

test('duplicate response uses the existing review without inserting it twice', async ({ page }) => {
  const existing = makeReview({ customerName: 'A happy customer' });
  await installGetRoute(page, (route) =>
    fulfillJson(
      route,
      200,
      buildGetData([existing], { totalCount: 1, summary: { averageRating: 5, reviewCount: 1 } })
    )
  );
  await installPostRoute(page, async (route) => {
    await fulfillJson(
      route,
      200,
      successPostBody({
        duplicate: true,
        message: 'Review already submitted.',
        data: { review: existing },
      })
    );
  });

  await page.goto(HARNESS_PATH);
  await openForm(page, 'metal-product-shell');
  await fillValidForm(page);
  await page.getByTestId('review-submit').click();

  await expect(page.getByTestId('reviews-notice')).toContainText('already submitted');
  const section = shell(page, 'metal-product-shell');
  // Single-review layout renders a centered card (no carousel); assert no duplicate visible review cards.
  await expect(section.locator('[data-testid="review-card"]:visible')).toHaveCount(1);
  await expect(section.getByTestId('review-carousel-item')).toHaveCount(0);
  await expect(section.getByTestId('review-summary-text')).toHaveText('5.0 out of 5 · 1 review');
});

test('unknown submission outcome preserves the key for a safe user retry', async ({ page }) => {
  let postCount = 0;
  const keys: string[] = [];
  await installGetRoute(page, (route) => {
    void fulfillJson(
      route,
      200,
      buildGetData([makeReview()], { totalCount: 1, summary: { averageRating: 5, reviewCount: 1 } })
    );
  });
  await installPostRoute(page, async (route, key) => {
    keys.push(key);
    postCount += 1;
    if (postCount === 1) {
      await fulfillJson(route, 503, {
        success: false,
        message: 'Review submission status could not be confirmed. Keep this submission key for retry.',
        code: 'SUBMISSION_STATUS_UNKNOWN',
        submissionId: REVIEW_ID,
      });
      return;
    }
    await fulfillJson(route, 201, successPostBody());
  });

  await page.goto(HARNESS_PATH);
  await openForm(page, 'metal-product-shell');
  await fillValidForm(page);
  await page.getByTestId('review-submit').click();

  await expect(page.getByTestId('review-submit-error')).toContainText('status is unconfirmed');
  await expect(page.getByRole('button', { name: 'Retry safely with same details' })).toBeVisible();
  await page.getByRole('button', { name: 'Retry safely with same details' }).click();

  await expect(page.getByTestId('reviews-notice')).toContainText('has been published');
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  expect(isHighEntropySubmissionKey(keys[0])).toBe(true);
});

test('400 field errors are displayed near the affected fields', async ({ page }) => {
  await installGetRoute(page, (route) => fulfillJson(route, 200, buildGetData([])));
  await installPostRoute(page, async (route) => {
    await fulfillJson(route, 400, {
      success: false,
      message: 'Review details are invalid.',
      errors: [
        { field: 'rating', message: 'Select a rating from 1 to 5 stars.' },
        { field: 'content', message: 'Review must be at least 10 characters.' },
      ],
    });
  });

  await page.goto(HARNESS_PATH);
  await openForm(page, 'metal-product-shell');
  await fillValidForm(page);
  await page.getByTestId('review-submit').click();

  const form = page.getByTestId('review-form');
  await expect(form.getByText('Select a rating from 1 to 5 stars.')).toBeVisible();
  await expect(form.getByText('Review must be at least 10 characters.')).toBeVisible();
  await expect(form.getByTestId('review-content')).toHaveValue(
    'The finish is excellent and the product arrived safely. Very happy with this purchase.'
  );
});

const errorCases = [
  {
    name: '413',
    status: 413,
    body: { success: false, message: 'Request is too large. Maximum 4 MB.' },
    headers: undefined,
    text: 'combined upload is too large',
  },
  {
    name: '429',
    status: 429,
    body: { success: false, message: 'Too many review submissions. Please try again later.' },
    headers: { 'Retry-After': '120' },
    text: '2 minutes',
  },
  {
    name: '500',
    status: 500,
    body: { success: false, message: 'Unable to submit review at this time.' },
    headers: undefined,
    text: 'could not submit your review',
  },
  {
    name: '503 SCHEMA_NOT_READY',
    status: 503,
    body: { success: false, message: 'Review system is not yet available.', code: 'SCHEMA_NOT_READY' },
    headers: undefined,
    text: 'temporarily unavailable',
  },
  {
    name: '503 REVIEWS_DISABLED',
    status: 503,
    body: { success: false, message: 'Review submissions are not enabled.', code: 'REVIEWS_DISABLED' },
    headers: undefined,
    text: 'not open yet',
  },
];

for (const errorCase of errorCases) {
  test(`submission error ${errorCase.name} stays customer-safe and preserves input`, async ({ page }) => {
    await installGetRoute(page, (route) => fulfillJson(route, 200, buildGetData([])));
    await installPostRoute(page, async (route) => {
      await fulfillJson(route, errorCase.status, errorCase.body, errorCase.headers);
    });

    await page.goto(HARNESS_PATH);
    await openForm(page, 'metal-product-shell');
    await fillValidForm(page);
    await page.getByTestId('review-submit').click();

    await expect(page.getByTestId('review-submit-error')).toContainText(errorCase.text);
    const form = page.getByTestId('review-form');
    await expect(form.getByTestId('review-content')).toHaveValue(
      'The finish is excellent and the product arrived safely. Very happy with this purchase.'
    );
    await expect(form.getByTestId('review-rating-5')).toHaveAttribute('aria-checked', 'true');
  });
}

test('submission loading state prevents duplicate requests', async ({ page }) => {
  let postCount = 0;
  await installGetRoute(page, (route) => {
    void fulfillJson(route, 200, buildGetData([]));
  });
  await installPostRoute(page, async (route) => {
    postCount += 1;
    await new Promise((resolve) => setTimeout(resolve, 500));
    await fulfillJson(route, 201, successPostBody());
  });

  await page.goto(HARNESS_PATH);
  await openForm(page, 'metal-product-shell');
  await fillValidForm(page);
  const submit = page.getByTestId('review-submit');
  await submit.click();
  await expect(submit).toBeDisabled();
  await expect(submit).toContainText('Publishing review…');
  await expect(page.getByTestId('reviews-notice')).toContainText('has been published');
  expect(postCount).toBe(1);
});

test('product switching does not leak form state between Metal and Home Decor', async ({ page }) => {
  await installGetRoute(page, (route, url) => {
    const productId = url.searchParams.get('productId');
    if (productId === METAL_PRODUCT_ID) {
      void fulfillJson(
        route,
        200,
        buildGetData([makeReview()], { totalCount: 1, summary: { averageRating: 5, reviewCount: 1 } })
      );
      return;
    }
    void fulfillJson(route, 200, buildGetData([]));
  });
  await installPostRoute(page, async (route) => {
    await fulfillJson(route, 201, successPostBody());
  });

  await page.goto(HARNESS_PATH);
  await expect(shell(page, 'metal-product-shell').getByTestId('review-summary-text')).toHaveText(
    '5.0 out of 5 · 1 review'
  );
  await expect(shell(page, 'home-decor-product-shell').getByTestId('review-summary-text')).toHaveText(
    'No reviews yet'
  );

  await openForm(page, 'metal-product-shell');
  const form = page.getByTestId('review-form');
  await form.getByTestId('review-rating-4').click();
  await form.getByTestId('review-name').fill('Metal customer');
  await form.getByTestId('review-content').fill('A review that must not leak into another product.');
  await page.keyboard.press('Escape');

  await openForm(page, 'home-decor-product-shell');
  const nextForm = page.getByTestId('review-form');
  await expect(nextForm.getByTestId('review-content')).toHaveValue('');
  await expect(nextForm.getByTestId('review-name')).toHaveValue('');
  for (let value = 1; value <= 5; value += 1) {
    await expect(nextForm.getByTestId(`review-rating-${value}`)).toHaveAttribute('aria-checked', 'false');
  }
});

test('responsive sweep checks all required widths and saves isolated screenshots', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Responsive sweep runs once in the chromium project.');

  const widths = [320, 360, 375, 390, 414, 430, 640, 768, 820, 1024, 1280, 1440, 1920];
  const longHindiReview = makeReview({
    content:
      'यह एक बहुत ही उपयोगी और सुंदर उत्पाद है। ' +
      'Its handcrafted finish feels premium, the packaging was careful, and the overall quality exceeded my expectations 😀👍. ' +
      'मैं इस Recommend करता हूँ और भविष्य में फिर से खरीदूँगा। '.repeat(8),
    customerName: 'Long Customer Name For Responsive Verification',
  });
  await installGetRoute(page, (route) =>
    fulfillJson(
      route,
      200,
      buildGetData(
        [longHindiReview, makeReview({ id: 'review-2' }), makeReview({ id: 'review-3' })],
        { totalCount: 3, summary: { averageRating: 4.7, reviewCount: 3 } }
      )
    )
  );
  await page.goto(HARNESS_PATH);

  const section = shell(page, 'metal-product-shell');
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await expect(section).toBeVisible();

    const metrics = await section.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }));
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);

    if (width < 768) {
      await expect(section.getByTestId('review-mobile-list')).toBeVisible();
      await expect(section.locator('[aria-label="Customer reviews carousel"]')).toBeHidden();
    } else {
      await expect(section.locator('[aria-label="Customer reviews carousel"]')).toBeVisible();
      await expect(section.getByTestId('review-mobile-list')).toBeHidden();
    }

    await page.screenshot({ path: testInfo.outputPath(`reviews-${width}px.png`) });
  }
});

test('confirmed success keeps its message when the refresh fails and offers manual retry', async ({ page }) => {
  let refreshFails = false;
  let published = false;
  let postCount = 0;

  await installGetRoute(page, (route) => {
    if (refreshFails) {
      return fulfillJson(route, 503, {
        success: false,
        message: 'Review system is not yet available.',
        code: 'SCHEMA_NOT_READY',
      });
    }
    const review = makeReview({
      customerName: 'A happy customer',
      content: 'The finish is excellent and the product arrived safely. Very happy with this purchase.',
      rating: 5,
    });
    return fulfillJson(
      route,
      200,
      buildGetData(published ? [review] : [], {
        totalCount: published ? 1 : 0,
        summary: published
          ? { averageRating: 5, reviewCount: 1 }
          : { averageRating: null, reviewCount: 0 },
      })
    );
  });
  await installPostRoute(page, async (route) => {
    postCount += 1;
    published = true;
    await fulfillJson(route, 201, successPostBody());
  });

  await page.goto(HARNESS_PATH);
  await openForm(page, 'metal-product-shell');
  await fillValidForm(page);
  refreshFails = true;
  await page.getByTestId('review-submit').click();

  await expect(page.getByTestId('reviews-notice')).toContainText(
    'submitted, but the list could not refresh yet'
  );
  await expect(page.getByTestId('reviews-refresh')).toBeVisible();
  expect(postCount).toBe(1);

  refreshFails = false;
  await page.getByTestId('reviews-refresh').click();
  await expect(page.getByTestId('reviews-notice')).toHaveText('Reviews are up to date.');
  const section = shell(page, 'metal-product-shell');
  // Single-review layout renders a centered card (no carousel); assert no duplicate visible review cards.
  await expect(section.locator('[data-testid="review-card"]:visible')).toHaveCount(1);
  await expect(section.getByTestId('review-carousel-item')).toHaveCount(0);
  await expect(page.getByTestId('reviews-refresh')).toHaveCount(0);
  expect(postCount).toBe(1);
});

test('dismissal during an active submission is blocked and preserves state across viewport changes', async ({ page }) => {
  const postGate: { release: (() => void) | null } = { release: null };
  let capturedKey = '';

  await installGetRoute(page, (route) => fulfillJson(route, 200, buildGetData([])));
  await installPostRoute(page, async (route, key) => {
    capturedKey = key;
    await new Promise<void>((resolve) => {
      postGate.release = resolve;
    });
    await fulfillJson(route, 201, successPostBody());
  });

  await page.goto(HARNESS_PATH);
  await openForm(page, 'metal-product-shell');
  await fillValidForm(page);
  const form = page.getByTestId('review-form');
  await form.getByTestId('review-photo-input').setInputFiles(await createPhotoFile('kept.png'));
  await expect(form.getByTestId('review-photo-preview')).toHaveCount(1);
  const originalContent = await form.getByTestId('review-content').inputValue();

  await page.getByTestId('review-submit').click();
  await expect(page.getByTestId('review-submit')).toBeDisabled();
  await page.getByTestId('review-form-modal').getByRole('button', { name: 'Close review form' }).click();
  await expect(page.getByTestId('review-dismiss-warning')).toBeVisible();
  await expect(page.getByTestId('review-form-modal')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(form.getByTestId('review-content')).toHaveValue(originalContent);
  await expect(form.getByTestId('review-name')).toHaveValue('A happy customer');
  await expect(form.getByTestId('review-photo-preview')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('review-form-modal')).toBeVisible();

  postGate.release?.();
  await expect(page.getByTestId('reviews-notice')).toContainText('has been published');
  expect(isHighEntropySubmissionKey(capturedKey)).toBe(true);
});

test('connection interruption auto-reconciles with the same submission key', async ({ page }) => {
  const keys: string[] = [];
  const bodies: string[] = [];
  let postCount = 0;

  await installGetRoute(page, (route) => fulfillJson(route, 200, buildGetData([])));
  await installPostRoute(page, async (route, key) => {
    postCount += 1;
    keys.push(key);
    bodies.push((route.request().postDataBuffer() ?? Buffer.alloc(0)).toString('utf8'));
    if (postCount === 1) {
      await route.abort('failed');
      return;
    }
    await fulfillJson(route, 200, {
      success: true,
      duplicate: postCount > 1,
      message: 'Review submitted successfully.',
      data: { review: makeReview() },
    });
  });

  await page.goto(HARNESS_PATH);
  await openForm(page, 'metal-product-shell');
  await fillValidForm(page);
  await page.getByTestId('review-submit').click();

  await expect(page.getByTestId('reviews-notice')).toContainText('already submitted');
  await expect(page.getByTestId('review-form-modal')).toHaveCount(0);
  expect(postCount).toBe(2);
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  const normalizeBody = (value: string) => value.replace(/------WebKitFormBoundary[^\r\n]+/g, '----BOUNDARY');
  expect(normalizeBody(bodies[1])).toBe(normalizeBody(bodies[0]));
  expect(isHighEntropySubmissionKey(keys[0])).toBe(true);
});

test('uncertain outcome blocks dismissal and keeps the retry key and photos', async ({ page }) => {
  const keys: string[] = [];

  await installGetRoute(page, (route) => fulfillJson(route, 200, buildGetData([])));
  await installPostRoute(page, async (route, key) => {
    keys.push(key);
    if (keys.length === 1) {
      await fulfillJson(route, 503, {
        success: false,
        message: 'Review submission status could not be confirmed.',
        code: 'SUBMISSION_STATUS_UNKNOWN',
        submissionId: REVIEW_ID,
      });
      return;
    }
    await fulfillJson(route, 201, successPostBody());
  });

  await page.goto(HARNESS_PATH);
  await openForm(page, 'metal-product-shell');
  await fillValidForm(page);
  const form = page.getByTestId('review-form');
  await form.getByTestId('review-photo-input').setInputFiles(await createPhotoFile('uncertain.png'));
  await expect(form.getByTestId('review-photo-preview')).toHaveCount(1);
  await page.getByTestId('review-submit').click();

  await expect(page.getByTestId('review-submit-error')).toContainText('status is unconfirmed');
  await page.getByTestId('review-form-modal').getByRole('button', { name: 'Close review form' }).click();
  await expect(page.getByTestId('review-dismiss-warning')).toContainText('could not confirm');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('review-form-modal')).toBeVisible();
  await expect(form.getByTestId('review-photo-preview')).toHaveCount(1);

  await page.getByRole('button', { name: 'Retry safely with same details' }).click();
  await expect(page.getByTestId('reviews-notice')).toContainText('has been published');
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
});

test('photo identity is content-based even when filenames and byte lengths collide', async ({ page }) => {
  await installGetRoute(page, (route) => fulfillJson(route, 200, buildGetData([])));
  await page.goto(HARNESS_PATH);
  await openForm(page, 'metal-product-shell');

  const first = await createPhotoFile('same-name.png', { r: 177, g: 138, b: 83 });
  const second = await createPhotoFile('same-name.png', { r: 83, g: 138, b: 177 });
  expect(first.name).toBe(second.name);
  expect(first.buffer.length).toBe(second.buffer.length);

  const form = page.getByTestId('review-form');
  await form.getByTestId('review-photo-input').setInputFiles([first, second]);
  await expect(form.getByTestId('review-photo-preview')).toHaveCount(2);
  await expect(form.getByTestId('review-photo-count')).toHaveText('2 / 3');
});
