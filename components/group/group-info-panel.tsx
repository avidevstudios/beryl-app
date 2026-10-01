"use client";

import { useRouter } from "next/navigation";
import { LogOut, Trash2 } from "lucide-react";
import { GroupAvatarUploader } from "@/components/group/group-avatar-uploader";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { GroupMemberListItem } from "@/components/group/group-member-list-item";
import { useGroupInfo, useGroupMembers } from "@/hooks/use-groups";
import {
  useLeaveGroup,
  useDeleteGroup,
  useRemoveGroupMember,
  usePromoteMember,
  useDemoteMember,
} from "@/hooks/use-group-mutations";

interface GroupInfoPanelProps {
  groupId: string;
}

export function GroupInfoPanel({ groupId }: GroupInfoPanelProps) {
  const router = useRouter();
  const { data: info, isLoading: infoLoading } = useGroupInfo(groupId);
  const { data: membersData, isLoading: membersLoading } = useGroupMembers(groupId);

  const leaveMutation = useLeaveGroup(groupId);
  const deleteMutation = useDeleteGroup(groupId);
  const removeMutation = useRemoveGroupMember(groupId);
  const promoteMutation = usePromoteMember(groupId);
  const demoteMutation = useDemoteMember(groupId);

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

  const handleLeave = () => {
    leaveMutation.mutate(undefined, { onSuccess: () => router.push("/groups") });
  };

  const handleDelete = () => {
    deleteMutation.mutate(undefined, { onSuccess: () => router.push("/groups") });
  };

  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <div className="flex flex-col items-center gap-2 text-center">
        <GroupAvatarUploader
          groupId={groupId}
          name={info.name}
          avatarUrl={info.avatarUrl}
          canChange={info.canChangeInfo}
        />
        <h1 className="text-xl font-semibold text-text">{info.name}</h1>
        {info.description && <p className="text-sm text-text-muted">{info.description}</p>}
        <p className="text-sm text-text-muted">{info.memberCount} members</p>
      </div>

      <div className="mt-6">
        <h2 className="mb-2 px-3 text-sm font-medium text-text-muted">Members</h2>
        {(membersData?.members ?? []).map((member) => (
          <GroupMemberListItem
            key={member.userId}
            member={member}
            viewerIsAdmin={info.viewerRole === "admin"}
            onRemove={(userId) => removeMutation.mutate(userId)}
            onPromote={(userId) => promoteMutation.mutate(userId)}
            onDemote={(userId) => demoteMutation.mutate(userId)}
          />
        ))}
      </div>

      <div className="mt-6 flex flex-col gap-2">
        <Button variant="secondary" onClick={handleLeave} disabled={leaveMutation.isPending}>
          <LogOut className="h-4 w-4" /> Leave group
        </Button>
        {info.isCreator && (
          <Button variant="destructive" onClick={handleDelete} disabled={deleteMutation.isPending}>
            <Trash2 className="h-4 w-4" /> Delete group
          </Button>
        )}
      </div>
    </div>
  );
}
