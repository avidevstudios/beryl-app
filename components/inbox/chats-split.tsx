"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { Inbox } from "@/components/inbox/inbox";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";

/**
 * Phase UI: from 1024 px the chat list sits beside the open chat
 * (docs/design/new-ui README, "Laptops"). Under 1024 px nothing changes: the
 * list page shows the list, a chat page shows the chat.
 * On /chat the page itself is the list, with a "pick a chat" panel beside it;
 * on a chat or group page the list is drawn here, beside the page.
 */
export function ChatsSplit({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "";
  const isList = pathname === "/chat";
  return (
    <div className="lg:flex lg:h-dvh">
      <aside
        aria-label={isList ? undefined : "Chats"}
        className={cn("lg:w-[380px] lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-border", isList ? "block" : "hidden lg:block")}
      >
        {isList ? children : <Inbox pane />}
      </aside>
      {isList ? (
        <div className="hidden min-w-0 flex-1 items-center justify-center lg:flex">
          <EmptyState icon={<MessageCircle aria-hidden="true" />} title="Pick a chat" description="Your conversation opens here, next to the list." />
        </div>
      ) : (
        <div className="min-w-0 flex-1">{children}</div>
      )}
    </div>
  );
}
