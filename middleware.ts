import { NextResponse, type NextRequest } from "next/server";
import { createNonce, isAdminPath, isKeyPagePath, NONCE_HEADER, securityHeaders } from "@/lib/security/headers";
import { APP_BRAND, berylOrigin, bitkorraOrigin } from "@/lib/brand";
import { routeDecision } from "@/lib/brand-routes";

/**
 * Phase I-2 — a fresh CSP nonce and the security headers on every response.
 * Next reads the nonce from the request's Content-Security-Policy header and
 * adds it to its own scripts; app/layout.tsx reads `x-nonce` for the theme script.
 *
 * Phase S-1 — each brand serves only its own routes (lib/brand-routes.ts):
 * a page that belongs to the other app is redirected there, and anything
 * else it doesn't serve answers 404.
 */
export function middleware(request: NextRequest) {
  const nonce = createNonce();
  const { pathname, search } = request.nextUrl;
  const headers = securityHeaders({
    nonce,
    isDev: process.env.NODE_ENV !== "production",
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    brand: APP_BRAND,
    // Phase I-4: Beryva key pages get the stricter policy.
    keyPage: isKeyPagePath(pathname),
    // Phase A-1: the admin console gets its own strict policy and noindex.
    adminPage: isAdminPath(pathname),
  });

  const decision = routeDecision(APP_BRAND, pathname);
  let response: NextResponse;
  if (decision.action === "serve") {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set(NONCE_HEADER, nonce);
    requestHeaders.set("Content-Security-Policy", headers["Content-Security-Policy"]!);
    response = NextResponse.next({ request: { headers: requestHeaders } });
  } else {
    const other = APP_BRAND === "bitkorra" ? berylOrigin() : bitkorraOrigin();
    if (decision.action === "other-app" && other) {
      response = NextResponse.redirect(new URL(`${pathname}${search}`, other), 307);
    } else if (pathname.startsWith("/api/")) {
      response = NextResponse.json({ error: { message: "Not found.", code: "not_found" } }, { status: 404 });
    } else {
      // A path no app route matches renders app/not-found.tsx with a 404.
      const requestHeaders = new Headers(request.headers);
      requestHeaders.set(NONCE_HEADER, nonce);
      requestHeaders.set("Content-Security-Policy", headers["Content-Security-Policy"]!);
      response = NextResponse.rewrite(new URL("/_brand/not-found", request.url), { request: { headers: requestHeaders } });
    }
  }
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  return response;
}

export const config = {
  // Everything except Next's hashed static files and the image optimizer.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
