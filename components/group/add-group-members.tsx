"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { MemberPicker } from "@/components/group/member-picker";
import { useAddGroupMembers } from "@/hooks/use-group-mutations";
import { ApiError } from "@/lib/api-client";

interface AddGroupMembersProps {
  groupId: string;
  currentUserId: string;
  existingMemberIds: string[];
  onDone: () => void;
  onError: (message: string) => void;
}

/**
 * Phase 8 — "Add members" for an existing group: the Phase 6 MemberPicker
 * (friends only), excluding current members, posting via the existing
 * useAddGroupMembers hook. The server re-checks canAddGroupMembers, the
 * member cap and blocks; partial rejections are reported back.
 */
export function AddGroupMembers({ groupId, currentUserId, existingMemberIds, onDone, onError }: AddGroupMembersProps) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const addMutation = useAddGroupMembers(groupId);

  const toggle = (userId: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });

  const handleAdd = () => {
    addMutation.mutate(Array.from(selected), {
      onSuccess: (result) => {
        const requested = result.requestedMemberIds?.length ?? 0;
        const rejected = result.rejectedMemberIds.length;
        const notes = [
          // Phase 12: "approve new members" is on and the adder isn't an admin.
          requested > 0 ? `${requested} ${requested === 1 ? "person was" : "people were"} sent to the admins for approval.` : null,
          rejected > 0 ? `${rejected} ${rejected === 1 ? "person" : "people"} couldn't be added.` : null,
        ].filter(Boolean);
        if (notes.length > 0) onError(notes.join(" "));
        setSelected(new Set());
        onDone();
      },
      onError: (err) => onError(err instanceof ApiError ? err.message : "Couldn't add members."),
    });
  };

  return (
    <div className="rounded-xl border border-border p-3">
      <MemberPicker
        currentUserId={currentUserId}
        excludeUserIds={existingMemberIds}
        selected={selected}
        onToggle={toggle}
      />
      <div className="mt-3 flex gap-2">
        <Button size="sm" onClick={handleAdd} disabled={selected.size === 0 || addMutation.isPending}>
          {addMutation.isPending && <Spinner />}
          Add {selected.size > 0 ? selected.size : ""}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
