import { admin } from "@/server/admin/route";
import { addNote } from "@/server/admin/users.service";

export const POST = admin<{ userId: string }>("users.notes", "write", ({ actor, params, body }) => addNote(actor, params.userId, body.text));
