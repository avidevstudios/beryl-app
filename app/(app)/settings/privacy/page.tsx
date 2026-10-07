"use client";

import { SettingsHeader } from "@/components/settings/settings-header";
import { PrivacySettingsForm } from "@/components/settings/privacy-settings-form";
import { Spinner } from "@/components/ui/spinner";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useUpdateProfile } from "@/hooks/use-settings";

/** Phase 14 — Settings → Privacy. Each change saves right away. */
export default function PrivacySettingsPage() {
  const { data } = useCurrentUser();
  const update = useUpdateProfile();

  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <SettingsHeader title="Privacy" description="Blocking someone always overrides these." />
      {!data ? (
        <div className="flex justify-center py-10">
          <Spinner className="h-6 w-6" />
        </div>
      ) : (
        <>
          <PrivacySettingsForm privacy={data.user.privacy} onChange={(privacy) => update.mutate({ privacy })} disabled={update.isPending} />
          <p className="mt-3 text-sm" role="status">
            {update.isError ? <span className="text-error">{update.error.message}</span> : update.isSuccess ? <span className="text-success">Saved</span> : null}
          </p>
        </>
      )}
    </div>
  );
}
