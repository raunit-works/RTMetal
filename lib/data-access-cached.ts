import { cache } from 'react';
import {
  getCategoriesAsync,
  getPublicProductWithCategoriesAsync,
} from '@/lib/data-access';

/**
 * Request-scoped memoized public reads.
 *
 * Next.js renders `generateMetadata` and the page component within the same
 * request. `cache()` de-duplicates these calls so a product detail request no
 * longer runs the same product/category queries twice, and a category request
 * runs its category query once instead of once per metadata/page/component call.
 *
 * Cache keys use primitive arguments only, so the memoization is reliable
 * (object-literal option bags would create a new key on every call).
 */
export const getPublicCategoriesCached = cache(async () =>
  getCategoriesAsync({ allowStaticFallback: false, products: [] })
);

export const getPublicProductWithCategoriesCached = cache(async (slug: string) =>
  getPublicProductWithCategoriesAsync(slug)
);
