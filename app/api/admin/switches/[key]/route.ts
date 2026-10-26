import { admin } from "@/server/admin/route";
import { pauseSwitch } from "@/server/admin/switches.service";

/** Phase A-1: pausing is instant. */
export const POST = admin<{ key: string }>("switches.pause", "write", ({ actor, params, body }) => pauseSwitch(actor, params.key, { message: body.message, reason: body.reason }));
