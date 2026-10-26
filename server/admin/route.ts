import type { NextRequest } from "next/server";
import { getCurrentSession } from "@/server/lib/session";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";
import { requestContext } from "@/server/beryva/request-context";
import { activeAdmin, type AuthFailure, type RequestInfo } from "@/server/admin/auth.service";
import { adminFailure, adminRoute, readBody, type RouteKind } from "@/server/admin/guard";
import type { AdminActor, AdminFailure } from "@/server/admin/audit";
import type { AdminPermission } from "@/lib/admin/config";

/**
 * Phase A-1: keeps the /api/admin route files thin. `admin()` runs the
 * guard (sign-in, admin, step-up, rate limit, permission), then the
 * handler, and turns a service failure into its HTTP answer.
 */
type Result = { ok: true } | AdminFailure;

export function admin<P = Record<string, never>>(
  permission: AdminPermission,
  kind: RouteKind,
  handler: (ctx: { actor: AdminActor; req: NextRequest; params: P; body: Record<string, unknown> }) => Promise<Result | Response>
) {
  return async (req: NextRequest, props: { params: Promise<P> }): Promise<Response> => {
    const route = await adminRoute(req, permission, kind);
    if (!route.ok) return route.response;
    const params = (await props?.params) ?? ({} as P);
    const raw = req.method === "GET" || req.method === "DELETE" ? {} : await readBody(req);
    if (raw === null && req.headers.get("content-type")?.includes("application/json")) return Errors.badRequest("That request isn't valid JSON.");
    const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    const result = await handler({ actor: route.actor, req, params, body });
    if (result instanceof Response) return result;
    if (!result.ok) return adminFailure(result);
    const { ok: _ok, ...data } = result as Record<string, unknown>;
    return jsonOk(data);
  };
}

/** The console's door (step-up and setting up a factor): a Beryl sign-in and an admin, no admin session yet. */
export async function doorRoute(req: NextRequest): Promise<{ ok: true; who: { userId: string; sessionId: string; info: RequestInfo } } | { ok: false; response: Response }> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, response: Errors.unauthorized() };
  if (!(await activeAdmin(session.userId))) return { ok: false, response: jsonError(404, "Not found.", "not_found") };
  const ctx = await requestContext(session.sessionId, req.headers);
  return { ok: true, who: { userId: session.userId, sessionId: session.sessionId, info: { ip: ctx.ip ?? null, device: ctx.device ?? null } } };
}

const AUTH_STATUS: Record<AuthFailure["reason"], number> = {
  not_admin: 404,
  rate_limited: 429,
  setup_required: 409,
  setup_code_invalid: 403,
  already_set_up: 409,
  challenge_invalid: 409,
  passkey_failed: 400,
  code_invalid: 400,
  no_factor: 404,
  server_misconfigured: 503,
};

export function authFailure(f: AuthFailure): Response {
  if (f.reason === "rate_limited") return Errors.rateLimited(f.resetAt ?? new Date());
  return jsonError(AUTH_STATUS[f.reason], f.message, f.reason);
}

export function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

export function searchParam(req: NextRequest, name: string): string | undefined {
  return req.nextUrl.searchParams.get(name) ?? undefined;
}
