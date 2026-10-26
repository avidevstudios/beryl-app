import { admin } from "@/server/admin/route";
import { requestResume } from "@/server/admin/switches.service";

/** Phase A-1: turning a feature back on is four-eyes: this only asks. */
export const POST = admin<{ key: string }>("switches.resume", "write", ({ actor, params, body }) => requestResume(actor, params.key, { reason: body.reason }));
