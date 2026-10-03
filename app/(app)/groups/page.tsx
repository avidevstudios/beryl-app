import { redirect } from "next/navigation";

/** Phase 11 — groups live in the unified chats list now. /groups/new and /groups/[id] are unchanged. */
export default function GroupsPage() {
  redirect("/chat?tab=groups");
}
