import { z } from "zod";

// Phase 12b — calls. SDP and candidates are size-limited before they're relayed.

const objectId = z.string().length(24);
/** A per-tab id (crypto.randomUUID()) — signaling is addressed to the tab that placed/answered the call. */
const deviceId = z.string().min(8).max(64).regex(/^[A-Za-z0-9-]+$/);

export const MAX_SDP_LENGTH = 16_000;
export const MAX_CANDIDATES_PER_SIGNAL = 50;
export const MAX_CANDIDATE_LENGTH = 1_000;

export const startCallSchema = z.object({
  calleeId: objectId,
  type: z.enum(["voice", "video"]),
  deviceId,
});

export const acceptCallSchema = z.object({ deviceId });

export const callParamsSchema = z.object({ callId: objectId });

const candidateSchema = z.object({
  candidate: z.string().max(MAX_CANDIDATE_LENGTH),
  sdpMid: z.string().max(64).nullable().optional(),
  sdpMLineIndex: z.number().int().min(0).max(64).nullable().optional(),
  usernameFragment: z.string().max(256).nullable().optional(),
});

export const callSignalSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("offer"), sdp: z.string().min(1).max(MAX_SDP_LENGTH) }),
  z.object({ type: z.literal("answer"), sdp: z.string().min(1).max(MAX_SDP_LENGTH) }),
  z.object({
    type: z.literal("candidates"),
    candidates: z.array(candidateSchema).min(1).max(MAX_CANDIDATES_PER_SIGNAL),
  }),
]);

/** Phase 12c — the signal route's body: a signal, plus (group calls) which participant it's for. */
export const callSignalRequestSchema = callSignalSchema.and(z.object({ to: objectId.optional() }));

/** Phase 12c — group calls: your mute/camera state rides on the heartbeat. */
export const callHeartbeatSchema = z
  .object({ muted: z.boolean().optional(), cameraOff: z.boolean().optional() })
  .optional();

export const startGroupCallSchema = z.object({ type: z.enum(["voice", "video"]), deviceId });

export const joinGroupCallSchema = z.object({ deviceId });

export const callHistoryQuerySchema = z.object({
  filter: z.enum(["all", "missed", "incoming", "outgoing"]).default("all"),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});
