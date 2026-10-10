"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { useInvitePreview, useJoinByLink, useCancelJoinRequest } from "@/hooks/use-group-invites";
import { ApiError } from "@/lib/api-client";

/**
 * Phase 12 — /join/[token]. Shows only what the server's preview returns
 * (name, photo, member count), then Join — or "Request to join" when the
 * group approves new members, with "Request sent" + Cancel afterwards.
 */
export function JoinGroupCard({ token }: { token: string }) {
  const router = useRouter();
  const preview = useInvitePreview(token);
  const join = useJoinByLink(token);
  const groupId = preview.data?.preview.groupId ?? "";
  const cancel = useCancelJoinRequest(groupId, token);
  const [error, setError] = useState<string | null>(null);

  if (preview.isLoading) {
    return (
      <div className="flex justify-center py-10">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  if (!preview.data) {
    const message = preview.error instanceof ApiError ? preview.error.message : "This invite link is invalid or has expired.";
    return (
      <div className="flex flex-col items-center gap-4">
        <EmptyState titleAs="h1" title="Can't open this invite" description={message} />
        <Link href="/chat" className="text-sm font-medium text-primary">
          Go to your chats
        </Link>
      </div>
    );
  }

  const g = preview.data.preview;
  const handleJoin = () => {
    setError(null);
    join.mutate(undefined, {
      onSuccess: (result) => {
        if (result.status === "joined") router.push(`/groups/${result.groupId}`);
      },
      onError: (err) => setError(err instanceof ApiError ? err.message : "Couldn't join the group."),
    });
  };
  const handleCancel = () => {
    setError(null);
    cancel.mutate(undefined, { onError: (err) => setError(err instanceof ApiError ? err.message : "Couldn't cancel.") });
  };

  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-surface p-6 text-center">
      <p className="text-xs uppercase tracking-wide text-text-muted">Group invite</p>
      <Avatar src={g.avatarUrl} name={g.name} size="xl" />
      <h1 className="text-xl font-semibold text-text">{g.name}</h1>
      <p className="text-sm text-text-muted">
        {g.memberCount} {g.memberCount === 1 ? "member" : "members"}
      </p>

      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}

      {g.viewerStatus === "member" && (
        <Button className="w-full" onClick={() => router.push(`/groups/${g.groupId}`)}>
          Open group
        </Button>
      )}

      {g.viewerStatus === "pending" && (
        <>
          <p className="text-sm font-medium text-text">Request sent</p>
          <p className="text-xs text-text-muted">An admin will review it. The group appears in your chats once you&apos;re approved.</p>
          <Button variant="secondary" className="w-full" onClick={handleCancel} disabled={cancel.isPending}>
            {cancel.isPending && <Spinner />}
            Cancel request
          </Button>
        </>
      )}

      {g.viewerStatus === "none" && (
        <>
          {g.approvalRequired && <p className="text-xs text-text-muted">An admin approves new members.</p>}
          <Button className="w-full" onClick={handleJoin} disabled={join.isPending}>
            {join.isPending && <Spinner />}
            {g.approvalRequired ? "Request to join" : "Join group"}
          </Button>
        </>
      )}
    </div>
  );
}
