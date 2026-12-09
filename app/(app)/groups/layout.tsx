import type { ReactNode } from "react";
import { ChatsSplit } from "@/components/inbox/chats-split";

/** Phase UI: group chats, group info and new groups sit beside the chat list from 1024 px. */
export default function GroupsLayout({ children }: { children: ReactNode }) {
  return <ChatsSplit>{children}</ChatsSplit>;
}
