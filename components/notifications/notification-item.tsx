"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { AtSign, Coins, Flag, Heart, Info, Link2, MessageCircle, PhoneMissed, Repeat2, Shield, Smile, UserPlus, Users } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { describeNotification, formatRelativeTime } from "@/lib/notifications";
import type { AppNotification } from "@/types/api";
import { DotBadge } from "@/components/ui/badge";

interface NotificationItemProps {
  notification: AppNotification;
  onOpen: (notification: AppNotification) => void;
  compact?: boolean;
}

/** The small icon on the avatar: what kind of notification it is (the Notifications designs). */
function kindIcon(type: AppNotification["type"]): { icon: ReactNode; tone: string } {
  switch (type) {
    case "beryva_payment":
      return { icon: <Coins />, tone: "text-accent" };
    case "community_like":
    case "video_like":
      return { icon: <Heart />, tone: "text-danger" };
    case "community_reply":
    case "video_comment":
      return { icon: <MessageCircle />, tone: "text-accent" };
    case "community_mention":
      return { icon: <AtSign />, tone: "text-accent" };
    case "community_repost":
      return { icon: <Repeat2 />, tone: "text-accent" };
    case "follow":
    case "friendship":
      return { icon: <UserPlus />, tone: "text-accent" };
    case "missed_call":
    case "missed_group_call":
      return { icon: <PhoneMissed />, tone: "text-danger" };
    case "message_reaction":
      return { icon: <Smile />, tone: "text-warning" };
    case "beryva_security":
      return { icon: <Shield />, tone: "text-warning" };
    case "community_report":
      return { icon: <Flag />, tone: "text-warning" };
    case "beryva_wallet_linked":
    case "beryva_wallet_unlinked":
      return { icon: <Link2 />, tone: "text-light" };
    case "beryl_notice":
      return { icon: <Info />, tone: "text-light" };
    default:
      return { icon: <Users />, tone: "text-light" };
  }
}

/**
 * Phase 11: one notification: avatar, bold name and action, relative time, unread dot.
 * Phase UI: the Notifications designs: a 44 px avatar with a small icon for
 * the kind, 14 px text, the time under it, a teal dot while unread.
 */
export function NotificationItem({ notification, onOpen, compact }: NotificationItemProps) {
  const router = useRouter();
  const { actorName, action } = describeNotification(notification);
  const kind = kindIcon(notification.type);
  const missed = notification.type === "missed_call" || notification.type === "missed_group_call";

  return (
    <button
      type="button"
      onClick={() => {
        onOpen(notification);
        if (notification.href) router.push(notification.href);
      }}
      className={cn(
        "flex w-full items-center gap-3 text-left transition-colors duration-fast",
        compact ? "rounded-[14px] p-2 hover:bg-surface-raised" : "min-h-[68px] py-3 hover:opacity-90"
      )}
    >
      <span className="relative shrink-0">
        <Avatar src={notification.actor?.avatarUrl ?? null} name={actorName} size={compact ? "sm" : "nav"} />
        <span
          aria-hidden="true"
          className={cn(
            "absolute -bottom-1 -right-1 flex h-[22px] w-[22px] items-center justify-center rounded-full border-2 border-bg bg-surface [&_svg]:h-3 [&_svg]:w-3 [&_svg]:stroke-[2.4]",
            kind.tone
          )}
        >
          {kind.icon}
        </span>
      </span>
      <span className="min-w-0 flex-1 text-sm leading-snug text-text">
        <b className="font-semibold">{actorName}</b> <span className={missed ? "text-danger" : "text-text-2"}>{action}</span>
        <span className="mt-0.5 block text-xs text-text-muted">{formatRelativeTime(notification.createdAt)}</span>
      </span>
      {!notification.read && <DotBadge label="Unread" />}
    </button>
  );
}
