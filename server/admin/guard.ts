import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { getCurrentSession } from "@/server/lib/session";
import { Errors, jsonError } from "@/server/lib/api-response";
import { rateLimiter } from "@/server/lib/rate-limit";
import { requestContext } from "@/server/beryva/request-context";
import { checkAdminSession } from "@/server/admin/auth.service";
import { audit, type AdminActor, type AdminFailure } from "@/server/admin/audit";
import { ADMIN_MAX_HOURS, ADMIN_RATE_LIMITS, can, type AdminPermission } from "@/lib/admin/config";

/**
 * Phase A-1: the check in front of every /api/admin route.
 *
 * 1. A normal Beryl sign-in (a live session).
 * 2. An active admin. Anyone else gets a plain 404, as if the console
 *    didn't exist.
 * 3. A live admin session for this Beryl session (the step-up): otherwise
 *    401 "step_up_required", and the console shows the step-up again.
 * 4. The per-admin rate limit for the kind of request.
 * 5. The role's permission. A refusal is written to the audit log.
 */
export const ADMIN_COOKIE = "beryl_admin";

export async function setAdminCookie(token: string): Promise<void> {
  const store = await cookies();
  store.set(ADMIN_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: ADMIN_MAX_HOURS * 3600,
  });
}

export async function clearAdminCookie(): Promise<void> {
  const store = await cookies();
  store.delete(ADMIN_COOKIE);
}

export async function adminCookie(): Promise<string | null> {
  return (await cookies()).get(ADMIN_COOKIE)?.value ?? null;
}

export type RouteKind = "read" | "write" | "export" | "upload";

export type AdminRouteResult = { ok: true; actor: AdminActor } | { ok: false; response: Response };

export async function adminRoute(req: NextRequest, permission: AdminPermission, kind: RouteKind = "read"): Promise<AdminRouteResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, response: Errors.unauthorized() };
  const check = await checkAdminSession(session.userId, session.sessionId, await adminCookie());
  if (!check.ok) {
    if (check.reason === "not_admin") return { ok: false, response: jsonError(404, "Not found.", "not_found") };
    return { ok: false, response: jsonError(401, "Confirm it's you to continue.", "step_up_required") };
  }
  const ctx = await requestContext(session.sessionId, req.headers);
  const actor: AdminActor = {
    userId: session.userId,
    role: check.admin.role,
    sessionId: session.sessionId,
    adminSessionId: check.session._id.toString(),
    ip: ctx.ip ?? null,
    device: ctx.device ?? null,
  };
  const { limit, windowSeconds } = ADMIN_RATE_LIMITS[kind];
  const rl = await rateLimiter.consume(`admin-${kind}:${session.userId}`, limit, windowSeconds);
  if (!rl.allowed) return { ok: false, response: Errors.rateLimited(rl.resetAt) };
  if (!can(actor.role, permission)) {
    await audit(actor, { action: "permission_denied", detail: `${permission} at ${req.nextUrl.pathname}`.slice(0, 300), outcome: "denied" });
    return { ok: false, response: jsonError(403, "Your role can't do that.", "forbidden") };
  }
  return { ok: true, actor };
}

const STATUS: Record<AdminFailure["reason"], number> = {
  forbidden: 403,
  not_found: 404,
  bad_input: 400,
  reason_required: 400,
  conflict: 409,
  own_request: 403,
  expired: 410,
  rate_limited: 429,
  failed: 502,
  four_eyes: 409,
};

export function adminFailure(failure: AdminFailure): Response {
  if (failure.reason === "rate_limited") return Errors.rateLimited(failure.resetAt ?? new Date());
  return jsonError(STATUS[failure.reason], failure.message, failure.reason);
}

/** Body JSON, or null when it isn't JSON. */
export async function readBody(req: NextRequest): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}
