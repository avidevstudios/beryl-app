"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { SettingsHeader } from "@/components/settings/settings-header";
import { BlockedUsersList } from "@/components/settings/blocked-users-list";
import { Spinner } from "@/components/ui/spinner";
import { useBlockedUsers } from "@/hooks/use-settings";
import { api } from "@/lib/api-client";

/** Phase 14 — Settings → Blocked users. */
export default function BlockedUsersPage() {
  const { data, isLoading, error } = useBlockedUsers();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<string | null>(null);
  const [unblockError, setUnblockError] = useState<string | null>(null);

  const unblock = async (userId: string) => {
    setPending(userId);
    setUnblockError(null);
    try {
      await api.delete(`/api/users/${userId}/block`);
      await queryClient.invalidateQueries({ queryKey: ["settings", "blocked"] });
      void queryClient.invalidateQueries({ queryKey: ["personal-profile", userId] });
      void queryClient.invalidateQueries({ queryKey: ["inbox"] });
    } catch (err) {
      setUnblockError(err instanceof Error ? err.message : "Couldn't unblock.");
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <SettingsHeader
        title="Blocked users"
        description="Blocked people can't message or call you or see your profile, status or channel, and you don't see theirs."
      />
      {isLoading ? (
        <div className="flex justify-center py-10">
          <Spinner className="h-6 w-6" />
        </div>
      ) : error ? (
        <p role="alert" className="text-sm text-error">Couldn&apos;t load blocked users.</p>
      ) : (
        <BlockedUsersList users={data?.users ?? []} onUnblock={unblock} pendingUserId={pending} />
      )}
      {unblockError && (
        <p className="mt-2 text-sm text-error" role="alert">
          {unblockError}
        </p>
      )}
    </div>
  );
}
