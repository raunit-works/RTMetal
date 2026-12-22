import { expect, test, type Page } from '@playwright/test';

import {
  handleAdminReviewDeleteRequest,
  handleAdminReviewDetailRequest,
  type AdminReviewServerDependencies,
} from '@/lib/review/admin-server';
import { getAdminReviewList, getAdminReviewsDashboard } from '@/lib/review/admin';
import {
  DEFAULT_ADMIN_REVIEW_QUERY,
  formatAdminReviewDate,
  formatAdminReviewDateTime,
  getAdminReviewPageState,
  isAdminReviewSchemaMissing,
  normalizeAdminReviewSearch,
  summarizeAdminReviews,
  type AdminReviewListItem,
  type AdminReviewQueryAdapter,
} from '@/lib/review/admin-view';
import type { ProductReviewStatus } from '@/lib/types';

const REVIEW_ID = '11111111-1111-4111-8111-111111111111';

async function openHarness(page: Page) {
  await page.goto('/dev/admin-reviews-harness');
  await expect(page.locator('main[data-hydrated="true"]')).toBeVisible();
}

function makeReview(index: number): AdminReviewListItem {
  return {
    id: `review-${index}`,
    productId: `product-${index}`,
    customerName: `Customer ${index}`,
    rating: (index % 5) + 1,
    content: `Review ${index}`,
    status: index % 4 === 0 ? 'archived' : 'published',
    productNameSnapshot: `Product ${index}`,
    division: index % 2 === 0 ? 'home_decor' : 'metal_services',
    categoryName: index % 2 === 0 ? 'Wall Decor' : 'Protective Coatings',
    createdAt: new Date(Date.UTC(2026, 10, 20 - index, 10, 0, 0)).toISOString(),
    updatedAt: new Date(Date.UTC(2026, 10, 20 - index, 10, 0, 0)).toISOString(),
    images: [],
  };
}

test.describe('admin review helpers', () => {
  test('clamps requested page to the available page count', () => {
    expect(getAdminReviewPageState(10, 99, 8)).toEqual({ page: 2, pageCount: 2, totalCount: 10 });
    expect(getAdminReviewPageState(0, 3, 8)).toEqual({ page: 1, pageCount: 1, totalCount: 0 });
    expect(getAdminReviewPageState(17, Number.NaN, 8)).toEqual({
      page: 1,
      pageCount: 3,
      totalCount: 17,
    });
  });

  test('normalizes untrusted search input without altering literal SQL pattern characters', () => {
    expect(normalizeAdminReviewSearch('  Jane, Doe  ')).toBe('Jane, Doe');
    expect(normalizeAdminReviewSearch('100%_\\done')).toBe('100%_\\done');
    expect(normalizeAdminReviewSearch('   ')).toBe('');
  });

  test('summarizes published-only ratings without false averages', () => {
    expect(
      summarizeAdminReviews([
        { ...makeReview(1), status: 'published', rating: 5 },
        { ...makeReview(2), status: 'published', rating: 4 },
        { ...makeReview(3), status: 'archived', rating: 2 },
      ])
    ).toEqual({ total: 3, published: 2, archived: 1, averageRating: 4.5 });
    expect(summarizeAdminReviews([])).toEqual({
      total: 0,
      published: 0,
      archived: 0,
      averageRating: null,
    });
  });

  test('recognizes missing review schema errors', () => {
    expect(isAdminReviewSchemaMissing({ code: '42P01' })).toBeTruthy();
    expect(isAdminReviewSchemaMissing({ message: 'Could not find the function public.is_admin()' })).toBeTruthy();
    expect(isAdminReviewSchemaMissing({ message: 'Network error' })).toBeFalsy();
  });

  test('formats admin review timestamps deterministically in India time', () => {
    expect(formatAdminReviewDateTime('2026-11-20T10:00:00.000Z')).toBe('20 Nov 2026, 03:30 pm');
    expect(formatAdminReviewDate('2026-11-20T10:00:00.000Z')).toBe('20 Nov 2026');
  });
});

test.describe('admin review data access contracts', () => {
  test('requests distinct pages and re-requests the last page for out-of-range input', async () => {
    const pages: number[] = [];
    const adapter: AdminReviewQueryAdapter = {
      async selectReviews(input) {
        pages.push(input.page);
        const rangeStart = (input.page - 1) * input.pageSize;
        const rows = Array.from(
          { length: Math.max(0, Math.min(8, 17 - rangeStart)) },
          (_, index) => makeReview(rangeStart + index + 1)
        );
        return { rows, count: 17 };
      },
      async selectStats() {
        return { total: 17, published: 13, archived: 4, averageRating: 4.4 };
      },
    };

    const firstPage = await getAdminReviewList(
      { ...DEFAULT_ADMIN_REVIEW_QUERY, page: 1, pageSize: 8 },
      adapter
    );
    const secondPage = await getAdminReviewList(
      { ...DEFAULT_ADMIN_REVIEW_QUERY, page: 2, pageSize: 8 },
      adapter
    );
    const outOfRangePage = await getAdminReviewList(
      { ...DEFAULT_ADMIN_REVIEW_QUERY, page: 99, pageSize: 8 },
      adapter
    );

    expect(pages).toEqual([1, 2, 99, 3]);
    expect(firstPage.reviews.map((review) => review.id)).not.toEqual(
      secondPage.reviews.map((review) => review.id)
    );
    expect(firstPage.page).toEqual({ page: 1, pageCount: 3, totalCount: 17 });
    expect(secondPage.page).toEqual({ page: 2, pageCount: 3, totalCount: 17 });
    expect(outOfRangePage.page).toEqual({ page: 3, pageCount: 3, totalCount: 17 });
    expect(outOfRangePage.reviews).toHaveLength(1);
  });

  test('uses exact database statistics instead of deriving ratings from the current page', async () => {
    const dashboard = await getAdminReviewsDashboard(
      { ...DEFAULT_ADMIN_REVIEW_QUERY, page: 1, pageSize: 8 },
      {
        async selectReviews() {
          return {
            rows: [
              { ...makeReview(1), rating: 5, status: 'published' },
              { ...makeReview(2), rating: 1, status: 'archived' },
            ],
            count: 2,
          };
        },
        async selectStats() {
          return { total: 2, published: 1, archived: 1, averageRating: 5 };
        },
      }
    );

    expect(dashboard.stats).toEqual({ total: 2, published: 1, archived: 1, averageRating: 5 });
    expect(dashboard.list.page).toEqual({ page: 1, pageCount: 1, totalCount: 2 });
  });
});

function createFakeServerDependencies(options: {
  isAdmin?: boolean;
  reviewExists?: boolean;
  removeError?: boolean;
  deleteError?: boolean;
  notificationLookupError?: boolean;
  notificationDeleteError?: boolean;
  linkedNotificationIds?: string[];
}) {
  const calls = {
    removedPaths: [] as string[],
    deleted: false,
    reviewDeleted: false,
    notificationDeletedIds: [] as string[],
    signedPaths: [] as string[],
    authCatalogQueries: [] as string[],
    serviceCatalogQueries: [] as string[],
    authReviewQueries: [] as string[],
    serviceReviewQueries: [] as string[],
    serviceClientRequested: 0,
    authClientRequested: 0,
  };

  const createDeniedQuery = (table: string) => {
    const error = { code: '42501', message: `permission denied for table ${table}` };
    const builder: any = {
      select() {
        return builder;
      },
      eq() {
        return builder;
      },
      order() {
        return builder;
      },
      maybeSingle: async () => ({ data: null, error }),
      then(resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) {
        return Promise.resolve({ data: null, error }).then(resolve, reject);
      },
    };
    return builder;
  };

  const createClient = (role: 'authenticated' | 'service_role') => ({
    from(table: string) {
      const isCatalog = table === 'products' || table === 'categories';
      const isReview = table === 'product_reviews' || table === 'product_review_images';

      if (role === 'service_role' && isCatalog) {
        calls.serviceCatalogQueries.push(table);
        return createDeniedQuery(table);
      }
      if (role === 'authenticated' && isReview) {
        calls.authReviewQueries.push(table);
        return createDeniedQuery(table);
      }
      if (isCatalog) calls.authCatalogQueries.push(table);
      if (isReview) calls.serviceReviewQueries.push(table);

      const filters: Record<string, string> = {};
      let inValues: string[] = [];
      let operation = 'select';
      const builder: any = {
        select() {
          return builder;
        },
        eq(key: string, value: string) {
          filters[key] = value;
          return builder;
        },
        in(key: string, values: string[]) {
          expect(key).toBe('id');
          inValues = values;
          return builder;
        },
        order() {
          return builder;
        },
        maybeSingle() {
          if (table === 'products') {
            return Promise.resolve({
              data: {
                id: filters.id ?? 'product-row',
                name: 'Brass Wall Piece',
                slug: 'brass-wall-piece',
                category_id: 'category-row',
              },
              error: null,
            });
          }
          if (table === 'categories') {
            return Promise.resolve({
              data: {
                id: filters.id ?? 'category-row',
                name: 'Wall Decor',
                main_section: 'home_decor',
              },
              error: null,
            });
          }
          if (table !== 'product_reviews') return Promise.resolve({ data: null, error: null });
          if (options.reviewExists === false) return Promise.resolve({ data: null, error: null });
          return Promise.resolve({
            data: {
              id: filters.id ?? REVIEW_ID,
              product_id: 'product-row',
              created_at: '2026-11-20T10:00:00.000Z',
              updated_at: '2026-11-21T10:00:00.000Z',
              customer_name: 'Asha Mehta',
              rating: 5,
              content: 'The brass finish looks excellent.',
              status: 'published',
              product_name_snapshot: 'Brass Wall Piece',
              product_slug_snapshot: 'brass-wall-piece',
            },
            error: null,
          });
        },
        delete() {
          operation = 'delete';
          return builder;
        },
        then(resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) {
          if (operation === 'delete') {
            if (table === 'admin_notifications') {
              if (options.notificationDeleteError) {
                return Promise.resolve({
                  error: { code: 'XX000', message: 'notification delete failed' },
                }).then(resolve, reject);
              }
              calls.notificationDeletedIds.push(...inValues);
              return Promise.resolve({ error: null }).then(resolve, reject);
            }
            if (options.deleteError) {
              return Promise.resolve({ error: { message: 'delete failed' } }).then(resolve, reject);
            }
            calls.deleted = true;
            calls.reviewDeleted = true;
            return Promise.resolve({ error: null }).then(resolve, reject);
          }
          if (table === 'admin_notifications') {
            if (options.notificationLookupError) {
              return Promise.resolve({
                data: null,
                error: { code: 'XX000', message: 'notification lookup failed' },
              }).then(resolve, reject);
            }
            const ids = options.linkedNotificationIds ?? [];
            return Promise.resolve({
              data: ids.map((id) => ({ id })),
              error: null,
            }).then(resolve, reject);
          }
          if (table === 'product_review_images') {
            return Promise.resolve({
              data: [{ storage_path: `${REVIEW_ID}/photo.jpg`, sort_order: 0, id: 'photo-row' }],
              error: null,
            }).then(resolve, reject);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
    storage: {
      from(bucket: string) {
        expect(bucket).toBe('review-photos');
        return {
          async createSignedUrl(path: string) {
            calls.signedPaths.push(path);
            return { data: { signedUrl: `https://signed.test/${path.split('/').pop()}` }, error: null };
          },
          async list() {
            return { data: [{ name: 'photo.jpg' }], error: null };
          },
          async remove(paths: string[]) {
            if (options.removeError) return { error: { message: 'remove failed' } };
            calls.removedPaths.push(...paths);
            return { error: null };
          },
        };
      },
    },
  });

  const serviceClient = createClient('service_role');
  const authClient = createClient('authenticated');
  const dependencies = {
    verifyAdmin: async () => ({
      isAdmin: options.isAdmin !== false,
      userId: options.isAdmin === false ? null : 'admin-user',
    }),
    getClient: () => {
      calls.serviceClientRequested += 1;
      return serviceClient as never;
    },
    getAuthClient: async () => {
      calls.authClientRequested += 1;
      return authClient as never;
    },
  } as AdminReviewServerDependencies;

  return { dependencies, calls };
}

function deleteRequest(includeOrigin = true) {
  return new Request('https://admin.test/api/admin/reviews/delete', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(includeOrigin ? { Origin: 'https://admin.test' } : {}),
    },
    body: JSON.stringify({ reviewId: REVIEW_ID }),
  });
}

test.describe('admin review management server contracts', () => {
  test('rejects non-admin and cross-origin deletion before storage or database access', async () => {
    const nonAdmin = createFakeServerDependencies({ isAdmin: false });
    const nonAdminResponse = await handleAdminReviewDeleteRequest(deleteRequest(), nonAdmin.dependencies);
    expect(nonAdminResponse.status).toBe(403);
    expect(nonAdmin.calls.removedPaths).toEqual([]);
    expect(nonAdmin.calls.deleted).toBe(false);

    const crossOrigin = createFakeServerDependencies({});
    const crossOriginResponse = await handleAdminReviewDeleteRequest(
      deleteRequest(false),
      crossOrigin.dependencies
    );
    expect(crossOriginResponse.status).toBe(403);
    expect(crossOrigin.calls.removedPaths).toEqual([]);
    expect(crossOrigin.calls.deleted).toBe(false);
  });

  test('rejects non-admin detail requests before requesting privileged clients', async () => {
    const { dependencies, calls } = createFakeServerDependencies({ isAdmin: false });
    const response = await handleAdminReviewDetailRequest(
      new Request(`https://admin.test/api/admin/reviews/detail?reviewId=${REVIEW_ID}`),
      dependencies
    );

    expect(response.status).toBe(403);
    expect(calls.serviceClientRequested).toBe(0);
    expect(calls.authClientRequested).toBe(0);
  });

  test('deletes stored photos before the review row', async () => {
    const { dependencies, calls } = createFakeServerDependencies({});
    const response = await handleAdminReviewDeleteRequest(deleteRequest(), dependencies);

    expect(response.status).toBe(200);
    expect(calls.removedPaths).toEqual([`${REVIEW_ID}/photo.jpg`]);
    expect(calls.deleted).toBe(true);
  });

  test('does not delete the review when photo removal fails', async () => {
    const { dependencies, calls } = createFakeServerDependencies({ removeError: true });
    const response = await handleAdminReviewDeleteRequest(deleteRequest(), dependencies);

    expect(response.status).toBe(502);
    expect(calls.deleted).toBe(false);
  });

  test('deletes the review and its linked notifications on success', async () => {
    const { dependencies, calls } = createFakeServerDependencies({
      linkedNotificationIds: ['notification-1', 'notification-2'],
    });
    const response = await handleAdminReviewDeleteRequest(deleteRequest(), dependencies);

    expect(response.status).toBe(200);
    expect(calls.removedPaths).toEqual([`${REVIEW_ID}/photo.jpg`]);
    expect(calls.reviewDeleted).toBe(true);
    expect(calls.notificationDeletedIds).toEqual(['notification-1', 'notification-2']);
  });

  test('aborts before deleting photos or the review when notification lookup fails', async () => {
    const { dependencies, calls } = createFakeServerDependencies({
      linkedNotificationIds: ['notification-1'],
      notificationLookupError: true,
    });
    const response = await handleAdminReviewDeleteRequest(deleteRequest(), dependencies);

    expect(response.status).toBe(503);
    expect(calls.removedPaths).toEqual([]);
    expect(calls.reviewDeleted).toBe(false);
    expect(calls.notificationDeletedIds).toEqual([]);
  });

  test('preserves notifications when review deletion fails', async () => {
    const { dependencies, calls } = createFakeServerDependencies({
      linkedNotificationIds: ['notification-1'],
      deleteError: true,
    });
    const response = await handleAdminReviewDeleteRequest(deleteRequest(), dependencies);

    expect(response.status).toBe(500);
    expect(calls.reviewDeleted).toBe(false);
    expect(calls.notificationDeletedIds).toEqual([]);
  });

  test('reports partial cleanup when notification deletion fails after review deletion', async () => {
    const { dependencies, calls } = createFakeServerDependencies({
      linkedNotificationIds: ['notification-1'],
      notificationDeleteError: true,
    });
    const response = await handleAdminReviewDeleteRequest(deleteRequest(), dependencies);

    expect(response.status).toBe(502);
    const payload = (await response.json()) as {
      deleted?: boolean;
      partialCleanup?: boolean;
      message?: string;
    };
    expect(payload.deleted).toBe(true);
    expect(payload.partialCleanup).toBe(true);
    expect(payload.message).toContain('admin notifications panel');
    expect(calls.reviewDeleted).toBe(true);
    expect(calls.notificationDeletedIds).toEqual([]);
  });

  test('deletes the review without notification work when none are linked', async () => {
    const { dependencies, calls } = createFakeServerDependencies({ linkedNotificationIds: [] });
    const response = await handleAdminReviewDeleteRequest(deleteRequest(), dependencies);

    expect(response.status).toBe(200);
    expect(calls.reviewDeleted).toBe(true);
    expect(calls.notificationDeletedIds).toEqual([]);
  });

  test('only deletes notifications linked to the review, preserving unrelated ones', async () => {
    const linked = ['notification-1', 'notification-3'];
    const { dependencies, calls } = createFakeServerDependencies({
      linkedNotificationIds: linked,
    });
    const response = await handleAdminReviewDeleteRequest(deleteRequest(), dependencies);

    expect(response.status).toBe(200);
    expect(calls.notificationDeletedIds).toEqual(linked);
    expect(calls.notificationDeletedIds).not.toContain('notification-unrelated');
  });

  test('denies non-admin deletion without requesting privileged clients', async () => {
    const { dependencies, calls } = createFakeServerDependencies({ isAdmin: false });
    const response = await handleAdminReviewDeleteRequest(deleteRequest(), dependencies);

    expect(response.status).toBe(403);
    expect(calls.serviceClientRequested).toBe(0);
    expect(calls.reviewDeleted).toBe(false);
    expect(calls.notificationDeletedIds).toEqual([]);
  });

  test('returns short-lived signed photo URLs without exposing storage paths', async () => {
    const { dependencies, calls } = createFakeServerDependencies({});
    const response = await handleAdminReviewDetailRequest(
      new Request(`https://admin.test/api/admin/reviews/detail?reviewId=${REVIEW_ID}`),
      dependencies
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const payload = (await response.json()) as {
      review: {
        productName: string;
        division: string | null;
        categoryName: string | null;
        content: string;
        rating: number;
        photos: Array<{ url: string }>;
      };
    };
    expect(payload.review.productName).toBe('Brass Wall Piece');
    expect(payload.review.division).toBe('home_decor');
    expect(payload.review.categoryName).toBe('Wall Decor');
    expect(payload.review.content).toBe('The brass finish looks excellent.');
    expect(payload.review.rating).toBe(5);
    expect(payload.review.photos[0]?.url).toBe('https://signed.test/photo.jpg');
    expect(calls.signedPaths).toEqual([`${REVIEW_ID}/photo.jpg`]);
    expect(JSON.stringify(payload)).not.toContain('storage_path');
  });

  test('uses authenticated catalogue reads and service-role review reads under QA privileges', async () => {
    const { dependencies, calls } = createFakeServerDependencies({});

    const response = await handleAdminReviewDetailRequest(
      new Request(`https://admin.test/api/admin/reviews/detail?reviewId=${REVIEW_ID}`),
      dependencies
    );

    expect(response.status).toBe(200);
    expect(calls.authCatalogQueries).toEqual(['products', 'categories']);
    expect(calls.serviceCatalogQueries).toEqual([]);
    expect(calls.serviceReviewQueries).toEqual(['product_reviews', 'product_review_images']);
    expect(calls.authReviewQueries).toEqual([]);
  });

  test('returns 404 for missing review and 500 for detail query failures', async () => {
    const missing = createFakeServerDependencies({});
    missing.dependencies.getClient = () => ({
      from: (table: string) => ({
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        }),
      }),
    }) as any;
    const missingResponse = await handleAdminReviewDetailRequest(
      new Request(`https://admin.test/api/admin/reviews/detail?reviewId=${REVIEW_ID}`),
      missing.dependencies
    );
    expect(missingResponse.status).toBe(404);

    const failed = createFakeServerDependencies({});
    failed.dependencies.getClient = () => ({
      from: (table: string) => ({
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: null, error: { code: 'XX000', message: 'boom' } }) }),
        }),
      }),
    }) as any;
    const failedResponse = await handleAdminReviewDetailRequest(
      new Request(`https://admin.test/api/admin/reviews/detail?reviewId=${REVIEW_ID}`),
      failed.dependencies
    );
    expect(failedResponse.status).toBe(500);

    const unavailable = createFakeServerDependencies({});
    unavailable.dependencies.getClient = () => {
      throw new Error('SERVICE_UNAVAILABLE: Supabase service configuration is not available.');
    };
    const unavailableResponse = await handleAdminReviewDetailRequest(
      new Request(`https://admin.test/api/admin/reviews/detail?reviewId=${REVIEW_ID}`),
      unavailable.dependencies
    );
    expect(unavailableResponse.status).toBe(503);
  });
});

test.describe('admin review management UI harness', () => {
  test('renders stats, filters, divisions and paginated review rows', async ({ page }) => {
    await openHarness(page);

    await expect(page.getByTestId('admin-reviews-panel')).toBeVisible();
    await expect(page.getByTestId('admin-review-stat-total')).toContainText('10');
    await expect(page.getByTestId('admin-review-stat-published')).toContainText('8');
    await expect(page.getByTestId('admin-review-stat-archived')).toContainText('2');
    await expect(page.getByTestId('review-unread-count')).toHaveText('2');
    await expect(page.getByTestId('admin-review-row')).toHaveCount(8);

    await page.getByTestId('admin-reviews-panel').getByRole('searchbox').fill('Brass Wall Piece');
    await expect(page.getByTestId('admin-review-row')).toHaveCount(5);

    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await page.getByLabel('Filter reviews by status').selectOption('archived');
    await expect(page.getByTestId('admin-review-row')).toHaveCount(2);
    await expect(page.getByTestId('admin-review-status').first()).toHaveText('Archived');

    await page.getByLabel('Filter reviews by division').selectOption('metal_services');
    await expect(page.getByTestId('admin-review-row')).toHaveCount(1);
  });

  test('opens review details with product, division, date and mock signed photo', async ({ page }) => {
    await openHarness(page);

    await page.getByTestId('admin-review-view').first().click();
    await expect(page.getByTestId('admin-review-detail-dialog')).toBeVisible();
    await expect(page.getByTestId('admin-review-detail-product')).not.toBeEmpty();
    await expect(page.getByTestId('admin-review-detail-division')).not.toHaveText('Unassigned division');
    await expect(page.getByTestId('admin-review-detail-date')).toContainText('2026');
    await expect(page.getByTestId('admin-review-detail-photo')).toHaveCount(1);
    await page.getByTestId('admin-review-detail-close').click();
    await expect(page.getByTestId('admin-review-detail-dialog')).toHaveCount(0);
  });

  test('archives and deletes reviews through local mock actions', async ({ page }) => {
    await openHarness(page);

    const firstRow = page.getByTestId('admin-review-row').first();
    await expect(firstRow).toHaveAttribute('data-status', 'published');
    await firstRow.getByTestId('admin-review-archive').click();
    await expect(firstRow).toHaveAttribute('data-status', 'archived');
    await expect(page.getByTestId('admin-review-stat-published')).toContainText('7');
    await expect(page.getByTestId('admin-review-stat-archived')).toContainText('3');

    await firstRow.getByTestId('admin-review-delete').click();
    await expect(firstRow).toContainText('cannot be undone');
    await firstRow.getByTestId('admin-review-delete-confirm').click();
    await expect(page.getByTestId('admin-review-stat-total')).toContainText('9');
    await expect(page.getByTestId('admin-review-row')).toHaveCount(8);
  });

  test('marks notifications read and opens a linked review', async ({ page }) => {
    await openHarness(page);

    await page.getByTestId('mark-all-notifications-read').click();
    await expect(page.getByTestId('review-unread-count')).toHaveText('0');
    await expect(page.getByTestId('admin-notification-row')).toHaveCount(3);
    await expect(page.locator('[data-testid="admin-notification-row"][data-read="true"]')).toHaveCount(3);

    await page.getByTestId('review-notification-view').first().click();
    await expect(page.getByTestId('admin-review-detail-dialog')).toBeVisible();

    await page.getByTestId('admin-review-detail-close').click();
    await page.getByTestId('delete-notification').first().click();
    await expect(page.getByTestId('admin-notification-row')).toHaveCount(2);
  });

  test('shows an unavailable state without false zero review statistics', async ({ page }) => {
    await openHarness(page);
    await page.getByTestId('harness-mode-unavailable').click();

    await expect(page.getByTestId('reviews-unavailable')).toBeVisible();
    await expect(page.getByTestId('admin-review-stat-total')).toHaveCount(0);
    await expect(page.getByTestId('admin-review-row')).toHaveCount(0);
    await expect(page.getByTestId('review-unread-count')).toHaveText('—');
  });

  test('fits the review dashboard within the viewport without horizontal overflow', async ({ page }) => {
    await openHarness(page);

    await expect(page.getByTestId('admin-reviews-panel')).toBeVisible();
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    await page.screenshot({
      path: `reports/phase4-admin-reviews/screenshots/admin-reviews-${test.info().project.name}.png`,
      fullPage: true,
    });
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1);
  });
});
