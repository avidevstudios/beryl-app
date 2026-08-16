import { NextResponse } from "next/server";

export function jsonError(status: number, message: string, code?: string) {
  return NextResponse.json({ error: { message, code } }, { status });
}

export function jsonOk<T>(data: T, status = 200) {
  return NextResponse.json(data, { status });
}

export const Errors = {
  unauthorized: () => jsonError(401, "You must be signed in.", "unauthorized"),
  forbidden: (reason?: string) => jsonError(403, "You don't have permission to do that.", reason ?? "forbidden"),
  notFound: (what = "Resource") => jsonError(404, `${what} not found.`, "not_found"),
  badRequest: (message: string) => jsonError(400, message, "bad_request"),
  rateLimited: (resetAt: Date) =>
    jsonError(429, `Too many requests. Try again after ${resetAt.toISOString()}.`, "rate_limited"),
  internal: () => jsonError(500, "Something went wrong on our end.", "internal_error"),
};
