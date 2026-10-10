"use client";

import Link from "next/link";
import { MessageCircle, Users, Search, LogOut, Phone, CircleDashed, Clapperboard, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { Avatar } from "@/components/ui/avatar";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useUnseenStatusCount } from "@/hooks/use-status";
import { api } from "@/lib/api-client";

/**
 * Chats, Groups, and Search are wired up so far. Status / Channels /
 * Calls / Profile links get added to this nav as each of those phases
 * lands — see README for the phase order.
 */
export function TopNav() {
  const { data } = useCurrentUser();
  const unseenStatus = useUnseenStatusCount().data?.count ?? 0;

  const handleLogout = async () => {
    await api.post("/api/auth/logout");
    // A full page load, not clear() + push(): clearing the cache made the still-mounted nav, bell,
    // heartbeat and call manager refetch signed-in endpoints as a signed-out user. A new document
    // also drops the client router cache, so Back asks the server again (which redirects to /login).
    window.location.replace("/login");
  };

  return (
    <header className="sticky top-0 z-10 flex h-14 items-center justify-between border-b border-border bg-surface px-4">
      <Link href="/chat" className="flex shrink-0 items-center gap-2 font-semibold text-primary">
        Beryl
      </Link>
      {/* On narrow screens the icons scroll sideways instead of running off the edge. */}
      <nav aria-label="Main" className="flex min-w-0 items-center gap-1 overflow-x-auto">
        <Link href="/chat" className="rounded p-2 hover:bg-surface-elevated" aria-label="Chats">
          <MessageCircle className="h-5 w-5 text-text" aria-hidden="true" />
        </Link>
        <Link href="/chat?tab=groups" className="rounded p-2 hover:bg-surface-elevated" aria-label="Groups">
          <Users className="h-5 w-5 text-text" aria-hidden="true" />
        </Link>
        <Link
          href="/status"
          className="relative rounded p-2 hover:bg-surface-elevated"
          aria-label={unseenStatus > 0 ? `Status, ${unseenStatus} with new updates` : "Status"}
        >
          <CircleDashed className="h-5 w-5 text-text" aria-hidden="true" />
          {unseenStatus > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-primary" aria-hidden="true" />}
        </Link>
        <Link href="/channels" className="rounded p-2 hover:bg-surface-elevated" aria-label="Channels">
          <Clapperboard className="h-5 w-5 text-text" aria-hidden="true" />
        </Link>
        <Link href="/calls" className="rounded p-2 hover:bg-surface-elevated" aria-label="Calls">
          <Phone className="h-5 w-5 text-text" aria-hidden="true" />
        </Link>
        <Link href="/search" className="rounded p-2 hover:bg-surface-elevated" aria-label="Search">
          <Search className="h-5 w-5 text-text" aria-hidden="true" />
        </Link>
        <NotificationBell />
        <Link href="/settings" className="rounded p-2 hover:bg-surface-elevated" aria-label="Settings">
          <Settings className="h-5 w-5 text-text" aria-hidden="true" />
        </Link>
        <ThemeToggle />
        {data?.user && (
          // Phase 8: your own profile page holds phone/channel setup.
          <Link href={`/u/${data.user.userId}`} aria-label="Your profile" className="rounded-full">
            <Avatar src={data.user.avatarUrl} name={data.user.name} size="sm" />
          </Link>
        )}
        <Button variant="ghost" size="icon" aria-label="Log out" onClick={handleLogout}>
          <LogOut className="h-4 w-4" aria-hidden="true" />
        </Button>
      </nav>
    </header>
  );
}
