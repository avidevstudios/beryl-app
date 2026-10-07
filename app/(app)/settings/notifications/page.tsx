"use client";

import { SettingsHeader } from "@/components/settings/settings-header";
import { NotificationPrefsForm } from "@/components/settings/notification-prefs-form";
import { DesktopNotificationsToggle } from "@/components/notifications/desktop-notifications-toggle";
import { Spinner } from "@/components/ui/spinner";
import { useNotificationPrefs, useUpdateNotificationPrefs } from "@/hooks/use-settings";

/** Phase 14 — Settings → Notifications: per-type switches and the desktop notifications opt-in. */
export default function NotificationSettingsPage() {
  const { data, isLoading } = useNotificationPrefs();
  const update = useUpdateNotificationPrefs();

  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <SettingsHeader title="Notifications" description="A type you switch off creates no notification and no popup." />
      <section className="rounded-lg border border-border bg-surface px-3">
        {isLoading || !data ? (
          <div className="flex justify-center py-10">
            <Spinner className="h-6 w-6" />
          </div>
        ) : (
          <NotificationPrefsForm prefs={data.prefs} onChange={(changes) => update.mutate(changes)} disabled={update.isPending} />
        )}
      </section>
      {update.isError && (
        <p className="mt-2 text-sm text-error" role="alert">
          {update.error.message}
        </p>
      )}
      <h2 className="mb-2 mt-6 text-sm font-semibold text-text">This browser</h2>
      <section className="rounded-lg border border-border bg-surface p-3">
        <DesktopNotificationsToggle />
      </section>
    </div>
  );
}
