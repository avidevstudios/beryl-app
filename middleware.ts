import { NextResponse, type NextRequest } from "next/server";
import { createNonce, isAdminPath, isKeyPagePath, NONCE_HEADER, securityHeaders } from "@/lib/security/headers";

/**
 * Phase I-2 — a fresh CSP nonce and the security headers on every response.
 * Next reads the nonce from the request's Content-Security-Policy header and
 * adds it to its own scripts; app/layout.tsx reads `x-nonce` for the theme script.
 */
export function middleware(request: NextRequest) {
  const nonce = createNonce();
  const headers = securityHeaders({
    nonce,
    isDev: process.env.NODE_ENV !== "production",
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    // Phase I-4: Beryva key pages get the stricter policy.
    keyPage: isKeyPagePath(request.nextUrl.pathname),
    // Phase A-1: the admin console gets its own strict policy and noindex.
    adminPage: isAdminPath(request.nextUrl.pathname),
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(NONCE_HEADER, nonce);
  requestHeaders.set("Content-Security-Policy", headers["Content-Security-Policy"]!);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  return response;
}

export const config = {
  // Everything except Next's hashed static files and the image optimizer.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
