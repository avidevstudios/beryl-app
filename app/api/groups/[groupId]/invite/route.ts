import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { getInviteStatus, createInviteLink, revokeInviteLink } from "@/server/services/group-invite.service";
import { createInviteSchema } from "@/validators/group";
import { Errors, jsonOk, groupJoinDenied } from "@/server/lib/api-response";

const paramsSchema = z.object({ groupId: z.string().length(24) });

/** Phase 12 — the invite link's settings and usage (never the link itself; only its hash is stored). */
export async function GET(_req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = paramsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid group id.");

  const result = await getInviteStatus(parsed.data.groupId, userId);
  if (!result.ok) return groupJoinDenied(result);
  return jsonOk({ invite: result.invite });
}

/** Creates the link, or resets it (admins only when one is active). The token is returned once. Rate-limited. */
export async function POST(req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = paramsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid group id.");

  const body = await req.json().catch(() => null);
  const parsedBody = createInviteSchema.safeParse(body);
  if (!parsedBody.success) return Errors.badRequest(parsedBody.error.errors[0]?.message ?? "Invalid request.");

  const result = await createInviteLink(parsed.data.groupId, userId, parsedBody.data);
  if (!result.ok) return groupJoinDenied(result);
  return jsonOk({ token: result.token, invite: result.invite });
}

/** Revokes the link (admins only). */
export async function DELETE(_req: NextRequest, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  const parsed = paramsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid group id.");

  const result = await revokeInviteLink(parsed.data.groupId, userId);
  if (!result.ok) return groupJoinDenied(result);
  return jsonOk({ revoked: true });
}
