import type { ReactNode } from "react";
import { ChatsSplit } from "@/components/inbox/chats-split";

/** Phase UI: the chat list beside the open chat from 1024 px. */
export default function ChatsLayout({ children }: { children: ReactNode }) {
  return <ChatsSplit>{children}</ChatsSplit>;
}
