import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

// A Supabase session is only ever present when one of its auth cookies is set
// (the SSR client stores `sb-<ref>-auth-token`, optionally chunked with a
// `.0`/`.1` suffix, and legacy `supabase-auth-token`). When no such cookie
// exists there is no session to refresh, so the network call to
// `auth.getUser()` can be skipped safely. Requests that do carry the cookie
// still refresh the session exactly as before.
function hasSupabaseAuthCookie(request: NextRequest): boolean {
  return request.cookies
    .getAll()
    .some(
      (cookie) =>
        cookie.name === 'supabase-auth-token' ||
        /^sb-.*-auth-token(?:\.\d+)?$/.test(cookie.name)
    );
}

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabasePublishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabasePublishableKey) {
    return response;
  }

  const pathname = request.nextUrl.pathname;
  const isAdminRoute = pathname.startsWith('/admin');

  // Logged-out visitors have no session to refresh. Skip the Supabase auth
  // round-trip on public routes; still send them to sign-in for admin routes.
  if (!hasSupabaseAuthCookie(request)) {
    if (isAdminRoute) {
      const redirectUrl = new URL('/login', request.url);
      redirectUrl.searchParams.set('redirectTo', pathname);
      return NextResponse.redirect(redirectUrl);
    }
    return response;
  }

  const supabase = createServerClient(supabaseUrl, supabasePublishableKey, {
    cookies: {
      get(name: string) {
        return request.cookies.get(name)?.value;
      },
      set(name: string, value: string, options: CookieOptions) {
        request.cookies.set({ name, value, ...options });
        response = NextResponse.next({
          request: {
            headers: request.headers,
          },
        });
        response.cookies.set({ name, value, ...options });
      },
      remove(name: string, options: CookieOptions) {
        request.cookies.set({ name, value: '', ...options });
        response = NextResponse.next({
          request: {
            headers: request.headers,
          },
        });
        response.cookies.set({ name, value: '', ...options });
      },
    },
  });

  // Refresh auth token session (only reached when a session cookie exists)
  const { data: { user } } = await supabase.auth.getUser();

  if (isAdminRoute) {
    if (!user) {
      const redirectUrl = new URL('/login', request.url);
      redirectUrl.searchParams.set('redirectTo', pathname);
      return NextResponse.redirect(redirectUrl);
    }

    // Verify admin authority via database function public.is_admin()
    const { data: isAdmin, error: rpcError } = await supabase.rpc('is_admin', {
      user_id: user.id,
    });

    if (rpcError || !isAdmin) {
      // Non-admin customer attempting to access /admin -> Redirect safely to home page
      const redirectUrl = new URL('/', request.url);
      redirectUrl.searchParams.set('error', 'unauthorized');
      return NextResponse.redirect(redirectUrl);
    }
  }

  return response;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
