"use client";

import type { ReactNode } from "react";
import { AccountMenu } from "@/components/nav/account-menu";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { DemoPill } from "@/components/demo/demo-banner";
import { cn } from "@/lib/utils";

interface MainTopBarProps {
  title: ReactNode;
  /** Icon buttons after the bell (e.g. New chat). */
  actions?: ReactNode;
  /** The avatar that opens the account menu, before the title (Chats). */
  account?: boolean;
  /** The bell, before the actions (Chats). */
  bell?: boolean;
  className?: string;
}

/**
 * Phase UI: the top of a main tab under 1024 px (docs/design/new-ui, Chats):
 * the account avatar, the 24 px / 800 title, the bell and the page's own
 * buttons. From 1024 px the side menu has the account and the bell, so only
 * the title and the page's buttons stay.
 */
export function MainTopBar({ title, actions, account = false, bell = false, className }: MainTopBarProps) {
  return (
    <div className={cn("flex min-h-11 items-center justify-between gap-3", className)}>
      <div className="flex min-w-0 items-center gap-2.5">
        {account && (
          <div className="lg:hidden">
            <AccountMenu variant="icon" />
          </div>
        )}
        {/* Phase UI: a demo account's pill, right after the avatar (where the avatar sits on screens without one). The side menu has it from 1024 px. */}
        <DemoPill className="lg:hidden" />
        <h1 className="truncate text-title text-text">{title}</h1>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {bell && (
          <div className="lg:hidden">
            <NotificationBell variant="icon" />
          </div>
        )}
        {actions}
      </div>
    </div>
  );
}
