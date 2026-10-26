import { admin } from "@/server/admin/route";
import { restrictUser, type RestrictInput } from "@/server/admin/users.service";
import { adminFail } from "@/server/admin/audit";

export const POST = admin<{ userId: string }>("users.restrict", "write", async ({ actor, params, body }) => {
  const action = body.action;
  if (action !== "warn" && action !== "suspend" && action !== "ban" && action !== "unban") return adminFail("bad_input", "Pick warn, suspend, ban or unban.");
  const input = (action === "suspend" ? { action, days: Number(body.days) } : { action }) as RestrictInput;
  return restrictUser(actor, params.userId, { ...input, reason: body.reason });
});
