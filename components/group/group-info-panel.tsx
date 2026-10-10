"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut, Trash2, Pencil, UserPlus, Settings, X } from "lucide-react";
import { GroupAvatarUploader } from "@/components/group/group-avatar-uploader";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { GroupMemberListItem } from "@/components/group/group-member-list-item";
import { GroupDetailsForm } from "@/components/group/group-details-form";
import { GroupSettingsForm } from "@/components/group/group-settings-form";
import { AddGroupMembers } from "@/components/group/add-group-members";
import { GroupInviteLink } from "@/components/group/group-invite-link";
import { GroupJoinRequests } from "@/components/group/group-join-requests";
import { useGroupInfo, useGroupMembers } from "@/hooks/use-groups";
import { useCurrentUser } from "@/hooks/use-current-user";
import {
  useLeaveGroup,
  useDeleteGroup,
  useRemoveGroupMember,
  usePromoteMember,
  useDemoteMember,
  useUpdateGroup,
} from "@/hooks/use-group-mutations";
import { ApiError } from "@/lib/api-client";

interface GroupInfoPanelProps {
  groupId: string;
}

function messageFor(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    // 403s carry the denial reason as the code (Errors.forbidden) — map the common ones to plain language.
    if (err.code === "insufficient_role") return "Only admins can do that.";
    if (err.code === "not_member") return "You're no longer a member of this group.";
    if (err.code === "member_cap_reached") return "This group is full.";
    return err.message;
  }
  return fallback;
}

export function GroupInfoPanel({ groupId }: GroupInfoPanelProps) {
  const router = useRouter();
  const { data: info, isLoading: infoLoading } = useGroupInfo(groupId);
  const { data: membersData, isLoading: membersLoading } = useGroupMembers(groupId);
  const { data: me } = useCurrentUser();

  const leaveMutation = useLeaveGroup(groupId);
  const deleteMutation = useDeleteGroup(groupId);
  const removeMutation = useRemoveGroupMember(groupId);
  const promoteMutation = usePromoteMember(groupId);
  const demoteMutation = useDemoteMember(groupId);
  const updateMutation = useUpdateGroup(groupId);

  // Phase 8: one inline, dismissible feedback banner for every group action.
  const [actionError, setActionError] = useState<string | null>(null);
  const [editingDetails, setEditingDetails] = useState(false);
  const [addingMembers, setAddingMembers] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  if (infoLoading || membersLoading) {
    return (
      <div className="flex justify-center py-10">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  if (!info) {
    return <EmptyState title="Couldn't load this group" description="Something went wrong. Try again." />;
  }

  const members = membersData?.members ?? [];
  const isAdmin = info.viewerRole === "admin";
  const onFail = (fallback: string) => (err: unknown) => setActionError(messageFor(err, fallback));

  const handleLeave = () => {
    leaveMutation.mutate(undefined, {
      onSuccess: () => router.push("/groups"),
      onError: onFail("Couldn't leave the group."),
    });
  };

  const handleDelete = () => {
    deleteMutation.mutate(undefined, {
      onSuccess: () => router.push("/groups"),
      onError: onFail("Couldn't delete the group."),
    });
  };

  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      {actionError && (
        <div
          role="alert"
          className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-error/40 bg-error/10 px-3 py-2 text-sm text-error"
        >
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} aria-label="Dismiss">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="flex flex-col items-center gap-2 text-center">
        <GroupAvatarUploader
          groupId={groupId}
          name={info.name}
          avatarUrl={info.avatarUrl}
          canChange={info.canChangeInfo}
        />
        {editingDetails ? (
          <GroupDetailsForm
            name={info.name}
            description={info.description}
            isSaving={updateMutation.isPending}
            onCancel={() => setEditingDetails(false)}
            onSave={(input) =>
              updateMutation.mutate(input, {
                onSuccess: () => setEditingDetails(false),
                onError: onFail("Couldn't update the group."),
              })
            }
          />
        ) : (
          <>
            <div className="flex items-center gap-1">
              <h1 className="text-xl font-semibold text-text">{info.name}</h1>
              {info.canChangeInfo && (
                <Button variant="ghost" size="sm" onClick={() => setEditingDetails(true)} aria-label="Edit group name and description">
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
            </div>
            {info.description && <p className="text-sm text-text-muted">{info.description}</p>}
          </>
        )}
        <p className="text-sm text-text-muted">{info.memberCount} members</p>
      </div>

      {/* Phase 12 — invite link (anyone who may add members; reset/revoke are admin-only) and pending requests (admins). */}
      {(info.canAddMembers || isAdmin) && <GroupInviteLink groupId={groupId} onError={setActionError} />}
      {isAdmin && <GroupJoinRequests groupId={groupId} onError={setActionError} />}

      <div className="mt-6">
        <div className="mb-2 flex items-center justify-between px-3">
          <h2 className="text-sm font-medium text-text-muted">Members ({members.length})</h2>
          {info.canAddMembers && !addingMembers && (
            <Button variant="ghost" size="sm" onClick={() => setAddingMembers(true)}>
              <UserPlus className="h-4 w-4" aria-hidden="true" /> Add members
            </Button>
          )}
        </div>
        {addingMembers && me && (
          <div className="mb-3">
            <AddGroupMembers
              groupId={groupId}
              currentUserId={me.user.userId}
              existingMemberIds={members.map((m) => m.userId)}
              onDone={() => setAddingMembers(false)}
              onError={setActionError}
            />
          </div>
        )}
        {members.map((member) => (
          <GroupMemberListItem
            key={member.userId}
            member={member}
            viewerIsAdmin={isAdmin}
            onRemove={(userId) =>
              removeMutation.mutate(userId, {
                onError: (err) =>
                  setActionError(
                    // canRemoveGroupMember: removing another ADMIN requires being the creator.
                    err instanceof ApiError && err.code === "insufficient_role"
                      ? "Only the group creator can remove another admin."
                      : messageFor(err, "Couldn't remove that member.")
                  ),
              })
            }
            onPromote={(userId) => promoteMutation.mutate(userId, { onError: onFail("Couldn't make them an admin.") })}
            onDemote={(userId) => demoteMutation.mutate(userId, { onError: onFail("Couldn't remove their admin role.") })}
          />
        ))}
      </div>

      {isAdmin && (
        <div className="mt-6 rounded-xl border border-border">
          <button
            type="button"
            className="flex w-full items-center justify-between px-4 py-3 text-sm font-medium text-text"
            onClick={() => setSettingsOpen((v) => !v)}
            aria-expanded={settingsOpen}
          >
            <span className="flex items-center gap-2">
              <Settings className="h-4 w-4 text-text-muted" aria-hidden="true" /> Group settings
            </span>
            <span className="text-text-muted">{settingsOpen ? "Hide" : "Show"}</span>
          </button>
          {settingsOpen && (
            <div className="border-t border-border px-4 py-4">
              <GroupSettingsForm
                permissions={info.permissions}
                isSaving={updateMutation.isPending}
                onSave={(permissions) =>
                  updateMutation.mutate({ permissions }, { onError: onFail("Couldn't save the group settings.") })
                }
              />
            </div>
          )}
        </div>
      )}

      <div className="mt-6 flex flex-col gap-2">
        <Button variant="secondary" onClick={handleLeave} disabled={leaveMutation.isPending}>
          <LogOut className="h-4 w-4" aria-hidden="true" /> Leave group
        </Button>
        {info.isCreator && (
          <Button variant="destructive" onClick={handleDelete} disabled={deleteMutation.isPending}>
            <Trash2 className="h-4 w-4" aria-hidden="true" /> Delete group
          </Button>
        )}
      </div>
    </div>
  );
}
