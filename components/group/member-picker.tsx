"use client";

import { Check } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { useFollowingList } from "@/hooks/use-follow-list";

interface MemberPickerProps {
  currentUserId: string;
  excludeUserIds?: string[];
  selected: Set<string>;
  onToggle: (userId: string) => void;
}

/**
 * Sources candidates from the viewer's friends list (Phase 4's
 * useFollowingList filtered to isFriend) — the natural "who can I add"
 * set, since group messaging assumes the same trust level as starting a
 * private chat. This is exactly the Phase 5 dependency flagged in the
 * Phase 4 plan ("the friends list is the natural source for a New Chat
 * picker"), now extended to group member selection too.
 */
export function MemberPicker({ currentUserId, excludeUserIds = [], selected, onToggle }: MemberPickerProps) {
  const query = useFollowingList(currentUserId);

  if (query.isLoading) {
    return (
      <div className="flex justify-center py-6">
        <Spinner className="h-5 w-5" />
      </div>
    );
  }

  const excludeSet = new Set(excludeUserIds);
  const friends = (query.data?.pages.flatMap((page) => page.items) ?? []).filter(
    (item) => item.relationship.isFriend && !excludeSet.has(item.userId)
  );

  if (friends.length === 0) {
    return (
      <EmptyState
        title="No friends to add"
        description="Friends are people who follow each other back — add some from Search first."
      />
    );
  }

  return (
    <div className="max-h-64 overflow-y-auto" role="listbox" aria-label="Select members">
      {friends.map((friend) => {
        const isSelected = selected.has(friend.userId);
        return (
          <button
            key={friend.userId}
            type="button"
            role="option"
            aria-selected={isSelected}
            onClick={() => onToggle(friend.userId)}
            className="flex w-full items-center justify-between gap-3 rounded-lg p-2 text-left hover:bg-surface-elevated"
          >
            <div className="flex items-center gap-3">
              <Avatar src={friend.avatarUrl} name={friend.displayName} size="sm" />
              <span className="text-sm text-text">{friend.displayName}</span>
            </div>
            {isSelected && <Check className="h-4 w-4 text-primary" aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}
