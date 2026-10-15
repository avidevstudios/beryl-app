import type { NextRequest } from "next/server";
import type { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { Errors, jsonError, mediaRejected } from "@/server/lib/api-response";
import type { MediaRejectionReason } from "@/types/media";

/**
 * Phase C-2: shared plumbing for the community routes, so each route stays
 * a few lines: sign-in, parsing and the refusal messages.
 */

const COMMUNITY_ERRORS: Record<string, { status: number; message: string }> = {
  not_found: {
    status: 404,
    message: "This community or post isn't available.",
  },
  forbidden: {
    status: 403,
    message: "Only the community's moderators can do that.",
  },
  not_member: { status: 403, message: "Join the community first." },
  rules_not_accepted: {
    status: 400,
    message: "Accept the community rules to join.",
  },
  owner_cannot_leave: {
    status: 400,
    message: "The owner can't leave. Delete the community instead.",
  },
  name_taken: {
    status: 409,
    message: "A community with that name already exists.",
  },
  empty: { status: 400, message: "Write something or add a photo or video." },
  too_long: { status: 400, message: "That post is too long." },
  invalid_parent: {
    status: 400,
    message: "The post you're replying to isn't available.",
  },
  own_post: { status: 400, message: "That's your own post." },
};

export function communityDenied(result: {
  reason: string;
  resetAt?: Date;
  attachmentReason?: MediaRejectionReason;
}) {
  if (result.reason === "rate_limited" && result.resetAt)
    return Errors.rateLimited(result.resetAt);
  if (result.reason === "invalid_attachment" && result.attachmentReason)
    return mediaRejected(result.attachmentReason);
  const known = COMMUNITY_ERRORS[result.reason];
  if (known) return jsonError(known.status, known.message, result.reason);
  return Errors.forbidden(result.reason);
}

export async function signedIn(): Promise<string | null> {
  return getCurrentUserId();
}

export async function readJson<T extends z.ZodTypeAny>(
  req: NextRequest,
  schema: T,
): Promise<{ ok: true; data: z.infer<T> } | { ok: false; response: Response }> {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return {
      ok: false,
      response: Errors.badRequest(
        parsed.error.errors[0]?.message ?? "Invalid request.",
      ),
    };
  return { ok: true, data: parsed.data };
}

export function readQuery<T extends z.ZodTypeAny>(
  req: NextRequest,
  schema: T,
  keys: string[],
): { ok: true; data: z.infer<T> } | { ok: false; response: Response } {
  const raw = Object.fromEntries(
    keys.map((k) => [k, req.nextUrl.searchParams.get(k) ?? undefined]),
  );
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    return {
      ok: false,
      response: Errors.badRequest("Invalid query parameters."),
    };
  return { ok: true, data: parsed.data };
}

export const isObjectId = (value: string) => /^[0-9a-f]{24}$/i.test(value);
