import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Session } from "@/models/Misc";

/** Phase I-3: where a wallet action came from, for the audit log and the security alert. */
export interface BeryvaRequestContext {
  sessionId?: string;
  /** e.g. "Chrome on Windows". */
  device?: string;
  ip?: string;
}

export async function requestContext(sessionId: string | undefined, headers: Headers): Promise<BeryvaRequestContext> {
  const ip = headers.get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 64) || undefined;
  if (!sessionId || !Types.ObjectId.isValid(sessionId)) return { ip };
  await connectToDatabase();
  const session = await Session.findById(sessionId).select("deviceName browser os").lean();
  const device = session ? (session.browser && session.os ? `${session.browser} on ${session.os}` : session.deviceName) : undefined;
  return { sessionId, device: device?.slice(0, 120), ip };
}
