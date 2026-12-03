import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getSupabaseServiceClient } from '@/lib/supabase/service';
import { verifyAdminAccess } from '@/lib/supabase/admin';
import type { MainSection } from '@/lib/types';

import {
  ADMIN_REVIEW_PHOTO_SIGN_SECONDS,
  isValidAdminReviewId,
  type AdminReviewDetail,
  type AdminReviewPhotoView,
} from './admin-view';

type AdminServiceClient = ReturnType<typeof getSupabaseServiceClient>;
type AdminAuthClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

export interface AdminIdentity {
  isAdmin: boolean;
  userId: string | null;
}

export interface AdminReviewServerDependencies {
  verifyAdmin: () => Promise<AdminIdentity>;
  getClient: () => AdminServiceClient;
  getAuthClient: () => Promise<AdminAuthClient>;
}

interface StorageEntry {
  name: string;
}

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
    },
  });
}

export function hasValidAdminMutationOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;

  try {
    const originUrl = new URL(origin);
    const requestUrl = new URL(request.url);
    const host = request.headers.get('x-forwarded-host') ?? requestUrl.host;
    const protocol = request.headers.get('x-forwarded-proto') ?? requestUrl.protocol.replace(':', '');

    return (
      !originUrl.username &&
      !originUrl.password &&
      (protocol === 'http' || protocol === 'https') &&
      originUrl.host === host &&
      originUrl.protocol === `${protocol}:`
    );
  } catch {
    return false;
  }
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function readNumber(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function redactLogValue(value: unknown): string {
  return typeof value === 'string'
    ? value
        .replace(/[\u0000-\u001F\u007F]+/g, ' ')
        .replace(/\bhttps?:\/\/[^\s]+/gi, '[redacted-url]')
        .replace(/\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*\b/g, '[redacted-token]')
        .replace(/\b(?:sb_secret|sb_publishable|service_role|apikey|authorization|bearer)\b[^\s]*/gi, '[redacted-secret]')
        .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted-email]')
        .replace(/\b(?:\+?\d[\d\s-]{7,}\d)\b/g, '[redacted-number]')
        .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[redacted-token]')
        .trim()
        .slice(0, 300)
    : '';
}

function getSanitizedError(error: unknown) {
  const details = error as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown } | null;
  return {
    code: redactLogValue(details?.code).slice(0, 40),
    message: redactLogValue(details?.message),
    details: redactLogValue(details?.details),
    hint: redactLogValue(details?.hint),
  };
}

async function requireAdmin(
  dependencies: AdminReviewServerDependencies
): Promise<AdminIdentity | Response> {
  let identity: AdminIdentity;
  try {
    identity = await dependencies.verifyAdmin();
  } catch {
    return jsonResponse(401, { message: 'Authentication is required.' });
  }
  if (!identity.isAdmin || !identity.userId) {
    return jsonResponse(403, { message: 'Administrator access is required.' });
  }
  return identity;
}

export async function handleAdminReviewDetailRequest(
  request: Request,
  dependencies: AdminReviewServerDependencies
): Promise<Response> {
  if (request.method !== 'GET') {
    return jsonResponse(405, { message: 'Method not allowed.' });
  }

  const admin = await requireAdmin(dependencies);
  if (admin instanceof Response) return admin;

  const reviewId = new URL(request.url).searchParams.get('reviewId') ?? '';
  if (!isValidAdminReviewId(reviewId)) {
    return jsonResponse(400, { message: 'Invalid review identifier.' });
  }

  let serviceClient: AdminServiceClient;
  try {
    serviceClient = dependencies.getClient();
  } catch {
    return jsonResponse(503, { message: 'Review service is not configured.' });
  }

  let authClient: AdminAuthClient;
  try {
    authClient = await dependencies.getAuthClient();
  } catch {
    return jsonResponse(503, { message: 'Review service is not configured.' });
  }

  const { data: review, error: reviewError } = await serviceClient
    .from('product_reviews')
    .select(
      [
        'id',
        'product_id',
        'customer_name',
        'rating',
        'content',
        'status',
        'created_at',
        'updated_at',
        'product_name_snapshot',
        'product_slug_snapshot',
      ].join(', ')
    )
    .eq('id', reviewId)
    .maybeSingle();

  if (reviewError) {
    const sanitized = getSanitizedError(reviewError);
    const code = sanitized.code;
    if (code === 'PGRST205' || code === '42P01' || code === '42883') {
      return jsonResponse(503, { message: 'Review database migrations are not applied.' });
    }
    console.error('[admin-review-detail] review query failed', {
      reviewId,
      code,
      message: sanitized.message,
      details: sanitized.details,
      hint: sanitized.hint,
    });
    return jsonResponse(500, { message: 'Could not load the review.' });
  }
  if (!review) return jsonResponse(404, { message: 'Review not found.' });

  const reviewRow = review as unknown as Record<string, unknown>;
  let product: Record<string, unknown> | null = null;
  let category: Record<string, unknown> | null = null;
  const productId = readString(reviewRow.product_id);

  if (productId) {
    const { data: productRow, error: productError } = await authClient
      .from('products')
      .select('id, name, slug, category_id')
      .eq('id', productId)
      .maybeSingle();

    if (productError) {
      const sanitized = getSanitizedError(productError);
      console.error('[admin-review-detail] product query failed', {
        reviewId,
        code: sanitized.code,
        message: sanitized.message,
        details: sanitized.details,
        hint: sanitized.hint,
      });
      return jsonResponse(500, { message: 'Could not load the review product.' });
    }

    product = (productRow as unknown as Record<string, unknown> | null) ?? null;
    const categoryId = readString(product?.category_id);

    if (categoryId) {
      const { data: categoryRow, error: categoryError } = await authClient
        .from('categories')
        .select('id, name, main_section')
        .eq('id', categoryId)
        .maybeSingle();

      if (categoryError) {
        const sanitized = getSanitizedError(categoryError);
        console.error('[admin-review-detail] category query failed', {
          reviewId,
          code: sanitized.code,
          message: sanitized.message,
          details: sanitized.details,
          hint: sanitized.hint,
        });
        return jsonResponse(500, { message: 'Could not load the review category.' });
      }

      category = (categoryRow as unknown as Record<string, unknown> | null) ?? null;
    }
  }

  const { data: imageRows, error: imageError } = await serviceClient
    .from('product_review_images')
    .select('id, storage_path, sort_order')
    .eq('review_id', reviewId)
    .order('sort_order', { ascending: true })
    .order('id', { ascending: true });

  if (imageError) {
    const sanitized = getSanitizedError(imageError);
    console.error('[admin-review-detail] photo query failed', {
      reviewId,
      code: sanitized.code,
      message: sanitized.message,
      details: sanitized.details,
      hint: sanitized.hint,
    });
    return jsonResponse(500, { message: 'Could not load review photos.' });
  }

  const photos: AdminReviewPhotoView[] = [];
  for (const row of imageRows ?? []) {
    const storagePath = readString(row.storage_path);
    if (!storagePath || !storagePath.startsWith(`${reviewId}/`)) continue;
    const { data, error } = await serviceClient.storage
      .from('review-photos')
      .createSignedUrl(storagePath, ADMIN_REVIEW_PHOTO_SIGN_SECONDS);
    if (error || !data?.signedUrl) {
      const sanitized = getSanitizedError(error);
      console.error('[admin-review-detail] signed url failed', {
        reviewId,
        photoId: String(row.id),
        code: sanitized.code,
        message: sanitized.message,
        details: sanitized.details,
        hint: sanitized.hint,
      });
      continue;
    }
    photos.push({
      id: String(row.id),
      url: data.signedUrl,
      sortOrder: readNumber(row.sort_order),
    });
  }

  const detail: AdminReviewDetail = {
    id: String(reviewRow.id),
    productId: String(reviewRow.product_id),
    productName:
      readString(product?.name) ?? readString(reviewRow.product_name_snapshot) ?? 'Product unavailable',
    productSlug: readString(product?.slug),
    division: (readString(category?.main_section) as MainSection | null) ?? null,
    categoryName: readString(category?.name),
    customerName: readString(reviewRow.customer_name),
    rating: readNumber(reviewRow.rating, 1),
    content: String(reviewRow.content ?? ''),
    status: reviewRow.status === 'archived' ? 'archived' : 'published',
    createdAt: String(reviewRow.created_at),
    updatedAt: String(reviewRow.updated_at),
    photos,
  };

  return jsonResponse(200, { review: detail });
}

export async function handleAdminReviewDeleteRequest(
  request: Request,
  dependencies: AdminReviewServerDependencies
): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse(405, { message: 'Method not allowed.' });
  }
  if (!hasValidAdminMutationOrigin(request)) {
    return jsonResponse(403, { message: 'Invalid request origin.' });
  }

  const admin = await requireAdmin(dependencies);
  if (admin instanceof Response) return admin;

  let reviewId = '';
  try {
    const body = (await request.json()) as { reviewId?: unknown };
    reviewId = typeof body.reviewId === 'string' ? body.reviewId : '';
  } catch {
    return jsonResponse(400, { message: 'Invalid request body.' });
  }
  if (!isValidAdminReviewId(reviewId)) {
    return jsonResponse(400, { message: 'Invalid review identifier.' });
  }

  const client = dependencies.getClient();
  const { data: review, error: reviewError } = await client
    .from('product_reviews')
    .select('id, created_at')
    .eq('id', reviewId)
    .maybeSingle();

  if (reviewError) return jsonResponse(500, { message: 'Could not verify the review.' });

  const { data: imageRows, error: imageError } = await client
    .from('product_review_images')
    .select('storage_path')
    .eq('review_id', reviewId);

  if (imageError) return jsonResponse(500, { message: 'Could not verify review photos.' });

  const storagePaths = new Set<string>();
  for (const row of imageRows ?? []) {
    const storagePath = readString(row.storage_path);
    if (!storagePath) continue;
    if (!storagePath.startsWith(`${reviewId}/`)) {
      return jsonResponse(500, {
        message: 'Review photos could not be safely removed. The review was not deleted.',
      });
    }
    storagePaths.add(storagePath);
  }

  const { data: listedFiles, error: listError } = await client.storage
    .from('review-photos')
    .list(reviewId);

  if (listError) {
    return jsonResponse(500, { message: 'Could not verify stored review photos. The review was not deleted.' });
  }

  for (const entry of (listedFiles ?? []) as StorageEntry[]) {
    const storagePath = entry.name.startsWith(`${reviewId}/`) ? entry.name : `${reviewId}/${entry.name}`;
    if (storagePath.startsWith(`${reviewId}/`)) storagePaths.add(storagePath);
  }

  // Capture notification IDs before any irreversible photo or review deletion.
  // The foreign key uses ON DELETE SET NULL, so deleting the review row would
  // nullify review_id and make the linked notifications unidentifiable. If the
  // lookup fails we abort before touching photos or the review, leaving all
  // existing data intact and allowing a clean retry.
  let linkedNotificationIds: string[] = [];
  if (review) {
    const { data: linkedNotifications, error: notificationLookupError } = await client
      .from('admin_notifications')
      .select('id')
      .eq('review_id', reviewId);
    if (notificationLookupError) {
      const sanitized = getSanitizedError(notificationLookupError);
      console.error('[admin-review-delete] notification lookup failed', {
        reviewId,
        code: sanitized.code,
        message: sanitized.message,
      });
      return jsonResponse(503, {
        message:
          'Linked notifications could not be read. The review and its photos were not deleted. Retry the deletion.',
        partialCleanup: false,
      });
    }
    linkedNotificationIds = (linkedNotifications ?? []).map((n) => n.id);
  }

  if (storagePaths.size > 0) {
    const { error: removeError } = await client.storage
      .from('review-photos')
      .remove(Array.from(storagePaths));
    if (removeError) {
      return jsonResponse(502, {
        message: 'Stored review photos could not be removed. The review was not deleted.',
        partialCleanup: true,
      });
    }
  }

  if (!review) {
    return jsonResponse(200, {
      deleted: true,
      alreadyRemoved: true,
      message: 'Review was already removed; no additional action was required.',
    });
  }

  const { error: deleteError } = await client.from('product_reviews').delete().eq('id', reviewId);
  if (deleteError) {
    return jsonResponse(500, {
      message: 'Review photos were removed, but the review record could not be deleted. Retry deletion.',
      partialCleanup: true,
    });
  }

  // Remove notifications linked to the successfully deleted review only.
  // This is a non-atomic follow-up: photo storage and the review row are
  // already gone at this point. If notification deletion fails, the foreign
  // key has already nullified review_id for these rows, so retrying the review
  // deletion cannot recover the association. The admin must remove the stale
  // notifications from the admin notifications panel.
  if (linkedNotificationIds.length > 0) {
    const { error: notificationError } = await client
      .from('admin_notifications')
      .delete()
      .in('id', linkedNotificationIds);
    if (notificationError) {
      const sanitized = getSanitizedError(notificationError);
      console.error('[admin-review-delete] notification cleanup failed', {
        reviewId,
        code: sanitized.code,
        message: sanitized.message,
      });
      return jsonResponse(502, {
        deleted: true,
        partialCleanup: true,
        message:
          'Review and its stored photos were deleted, but its linked notifications could not be removed. Delete the remaining notifications from the admin notifications panel.',
      });
    }
  }

  return jsonResponse(200, {
    deleted: true,
    message: 'Review and its stored photos were permanently deleted.',
  });
}

export function createAdminReviewServerHandlers() {
  return {
    verifyAdmin: async (): Promise<AdminIdentity> => {
      const result = await verifyAdminAccess();
      return { isAdmin: result.isAdmin, userId: result.userId };
    },
    getClient: getSupabaseServiceClient,
    getAuthClient: createSupabaseServerClient,
  } satisfies AdminReviewServerDependencies;
}
