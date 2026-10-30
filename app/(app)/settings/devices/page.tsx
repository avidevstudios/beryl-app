"use client";

import { SettingsHeader } from "@/components/settings/settings-header";
import { SessionsList } from "@/components/settings/sessions-list";
import { Spinner } from "@/components/ui/spinner";
import { useRevokeOtherSessions, useRevokeSession, useSessions } from "@/hooks/use-settings";
import { BRAND } from "@/lib/brand";

/** Phase 14 — Settings → Devices. A device you log out is signed out on its next request. */
export default function DevicesPage() {
  const { data, isLoading, error } = useSessions();
  const revoke = useRevokeSession();
  const revokeOthers = useRevokeOtherSessions();
  const pending = revoke.isPending ? (revoke.variables ?? null) : revokeOthers.isPending ? "others" : null;
  const mutationError = revoke.error ?? revokeOthers.error;

  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <SettingsHeader title="Devices" description={`Where you're signed in to ${BRAND.name}.`} />
      {isLoading ? (
        <div className="flex justify-center py-10">
          <Spinner className="h-6 w-6" />
        </div>
      ) : error ? (
        <p role="alert" className="text-sm text-error">Couldn&apos;t load your devices.</p>
      ) : (
        <SessionsList
          sessions={data?.sessions ?? []}
          onRevoke={(id) => revoke.mutate(id)}
          onRevokeOthers={() => revokeOthers.mutate()}
          pending={pending}
        />
      )}
      {mutationError && (
        <p className="mt-2 text-sm text-error" role="alert">
          {mutationError.message}
        </p>
      )}
    </div>
  );
}
