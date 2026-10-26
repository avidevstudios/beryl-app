import { admin, searchParam } from "@/server/admin/route";
import { searchUsers } from "@/server/admin/users.service";

export const dynamic = "force-dynamic";

export const GET = admin("users.view", "read", ({ actor, req }) => searchUsers(actor, searchParam(req, "q") ?? ""));
