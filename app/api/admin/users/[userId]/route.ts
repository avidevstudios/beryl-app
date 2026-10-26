import { admin } from "@/server/admin/route";
import { getUser } from "@/server/admin/users.service";

export const dynamic = "force-dynamic";

export const GET = admin<{ userId: string }>("users.view", "read", ({ actor, params }) => getUser(actor, params.userId));
