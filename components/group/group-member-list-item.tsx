import Link from "next/link";
import { Shield } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import type { GroupMember } from "@/types/api";

interface GroupMemberListItemProps {
  member: GroupMember;
  viewerIsAdmin: boolean;
  onRemove?: (userId: string) => void;
  onPromote?: (userId: string) => void;
  onDemote?: (userId: string) => void;
}

/**
 * Admin/remove actions are rendered purely based on the viewerIsAdmin
 * prop the caller passes in (derived from GroupInfo.viewerRole, which
 * the server already computed via group-permission.service.ts) — this
 * component makes no permission decisions of its own. The actual
 * mutation calls still go through the real promote/demote/remove routes,
 * which re-check authorization server-side regardless of what this
 * renders.
 */
export function GroupMemberListItem({
  member,
  viewerIsAdmin,
  onRemove,
  onPromote,
  onDemote,
}: GroupMemberListItemProps) {
  const canManage = viewerIsAdmin && !member.isSelf;

  return (
    <div className="flex items-center justify-between gap-3 rounded-lg p-3 hover:bg-surface-elevated">
      <Link href={`/u/${member.userId}`} className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar src={member.avatarUrl} name={member.name} size="md" />
        <div className="min-w-0">
          <p className="truncate font-medium text-text">
            {member.name}
            {member.isSelf && <span className="text-text-muted"> (You)</span>}
          </p>
          <p className="truncate text-sm text-text-muted">@{member.username}</p>
        </div>
      </Link>
      {member.role === "admin" && (
        <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-primary">
          <Shield className="h-3.5 w-3.5" aria-hidden="true" />
          Admin
        </span>
      )}
      {canManage && (
        <div className="flex shrink-0 gap-1">
          {member.role === "member" ? (
            <Button variant="ghost" size="sm" onClick={() => onPromote?.(member.userId)}>
              Make admin
            </Button>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => onDemote?.(member.userId)}>
              Remove admin
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="text-error hover:text-error"
            onClick={() => onRemove?.(member.userId)}
          >
            Remove
          </Button>
        </div>
      )}
    </div>
  );
}
