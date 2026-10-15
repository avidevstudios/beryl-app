import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/server/lib/session";
import { getChatIfParticipant } from "@/server/services/chat.service";
import { publishTyping } from "@/server/services/message.service";
import { publishInboxTyping } from "@/server/services/realtime/user-topic.service";
import { getRelationshipState } from "@/server/services/relationship.service";
import { typingSchema } from "@/validators/chat";
import { Errors, jsonOk } from "@/server/lib/api-response";

const paramsSchema = z.object({ chatId: z.string().length(24) });

/**
 * Typing is realtime-only — no persistence — but still requires proving
 * chat participation before broadcasting into that chat's channel, same
 * ownership bar as sending an actual message.
 */
export async function POST(req: NextRequest, props: { params: Promise<{ chatId: string }> }) {
  const params = await props.params;
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const parsedParams = paramsSchema.safeParse(params);
  if (!parsedParams.success) return Errors.badRequest("Invalid chat id.");

  const body = await req.json().catch(() => null);
  const parsedBody = typingSchema.safeParse(body);
  if (!parsedBody.success) return Errors.badRequest("Invalid request.");

  const chat = await getChatIfParticipant(parsedParams.data.chatId, userId);
  if (!chat) return Errors.forbidden("not_participant");

  await publishTyping(chat._id, userId, parsedBody.data.isTyping);
  // Phase 11: "typing…" in the other person's unified list — never across a block.
  const otherId = chat.participantIds.find((p) => p.toString() !== userId);
  if (otherId) {
    const state = await getRelationshipState(userId, otherId);
    if (!state.isBlockedByViewer && !state.isBlockedByTarget) {
      await publishInboxTyping(otherId, chat._id, parsedBody.data.isTyping);
    }
  }

  return jsonOk({ sent: true });
}
