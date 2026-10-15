import type { Metadata } from "next";
import { Inbox } from "@/components/inbox/inbox";
import type { InboxFilter } from "@/types/api";

export const metadata: Metadata = {
  title: "Chats",
  description: "Your private chats and groups.",
};

const FILTERS: InboxFilter[] = ["all", "unread", "groups"];

/** Phase 11 — the unified chats list is the home screen. `?tab=unread|groups` opens a tab (e.g. /groups redirects here). */
export default async function ChatListPage(props: { searchParams: Promise<{ tab?: string }> }) {
  const searchParams = await props.searchParams;
  const tab = FILTERS.find((f) => f === searchParams.tab) ?? "all";
  return <Inbox key={tab} initialFilter={tab} />;
}
