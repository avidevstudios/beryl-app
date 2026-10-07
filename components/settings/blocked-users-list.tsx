"use client";

import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import type { BlockedUser } from "@/types/api";

interface BlockedUsersListProps {
  users: BlockedUser[];
  onUnblock: (userId: string) => void;
  pendingUserId?: string | null;
}

/** Phase 14 — Settings → Blocked: everyone you've blocked, each with Unblock. */
export function BlockedUsersList({ users, onUnblock, pendingUserId }: BlockedUsersListProps) {
  if (users.length === 0) {
    return <p className="text-sm text-text-muted">You haven&apos;t blocked anyone.</p>;
  }
  return (
    <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
      {users.map((user) => (
        <li key={user.userId} className="flex items-center gap-3 p-3">
          <Avatar src={user.avatarUrl} name={user.name} size="sm" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="truncate font-medium text-text">{user.name}</p>
            <p className="truncate text-xs text-text-muted">@{user.username}</p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onUnblock(user.userId)}
            disabled={pendingUserId === user.userId}
            aria-label={`Unblock ${user.name}`}
          >
            {pendingUserId === user.userId ? "Unblocking…" : "Unblock"}
          </Button>
        </li>
      ))}
    </ul>
  );
}

