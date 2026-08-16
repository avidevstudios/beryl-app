import Link from "next/link";
import { MessageCircle } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { buttonVariants } from "@/components/ui/button";
import type { PhoneSearchResult } from "@/types/api";

interface PersonalProfileResultProps {
  profile: NonNullable<PhoneSearchResult["profile"]>;
}

/**
 * Phone-discovered result. No Follow button here — per docs/architecture.md
 * §1, phone discovery goes straight to a "Message" action. Whether the
 * message actually sends is still enforced server-side by canMessage() the
 * moment a message is posted — this link doesn't assume permission, it
 * just navigates to the chat, where the compose box itself will surface a
 * clear error if sending turns out to be disallowed.
 */
export function PersonalProfileResult({ profile }: PersonalProfileResultProps) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg p-3 hover:bg-surface-elevated">
      <Link href={`/u/${profile.userId}`} className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar src={profile.avatarUrl} name={profile.name} size="md" />
        <div className="min-w-0">
          <p className="truncate font-medium text-text">{profile.name}</p>
          <p className="truncate text-sm text-text-muted">@{profile.username}</p>
        </div>
      </Link>
      <Link href={`/chat/new?userId=${profile.userId}`} className={buttonVariants({ variant: "primary", size: "sm" })}>
        <MessageCircle className="h-4 w-4" /> Message
      </Link>
    </div>
  );
}
