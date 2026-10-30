"use client";

import Link from "next/link";
import { SettingsHeader } from "@/components/settings/settings-header";
import { PhotoSetting } from "@/components/settings/photo-setting";
import { ProfileSettingsForm } from "@/components/settings/profile-settings-form";
import { Spinner } from "@/components/ui/spinner";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useUpdateChannel, useUpdateProfile } from "@/hooks/use-settings";
import { APP_BRAND } from "@/lib/brand";

/** Phase 14 — Settings → Profile: personal name/bio/photo, and the channel's if you have one. */
export default function ProfileSettingsPage() {
  const { data } = useCurrentUser();
  const updateProfile = useUpdateProfile();
  const updateChannel = useUpdateChannel();

  if (!data) {
    return (
      <div className="flex justify-center py-20">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }
  const { user, channelProfile } = data;

  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <SettingsHeader title="Profile" description="What people see on your profile and in chats." />
      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <PhotoSetting kind="profile" userId={user.userId} name={user.name} avatarUrl={user.avatarUrl} />
        <ProfileSettingsForm
          idPrefix="profile"
          nameLabel="Display name"
          initialName={user.name}
          initialBio={user.bio ?? ""}
          onSave={(values) => updateProfile.mutate(values)}
          isSaving={updateProfile.isPending}
          error={updateProfile.error?.message ?? null}
          saved={updateProfile.isSuccess}
        />
      </section>

      {/* Phase S-1: channels are a Beryl feature. */}
      {APP_BRAND === "beryl" && <h2 className="mb-2 mt-6 text-sm font-semibold text-text">Channel</h2>}
      {APP_BRAND !== "beryl" ? null : channelProfile ? (
        <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
          <PhotoSetting kind="channel" userId={user.userId} name={channelProfile.displayName} avatarUrl={channelProfile.avatarUrl} />
          <ProfileSettingsForm
            idPrefix="channel"
            nameLabel="Channel name"
            initialName={channelProfile.displayName}
            initialBio={channelProfile.bio ?? ""}
            onSave={(values) => updateChannel.mutate({ displayName: values.name, bio: values.bio })}
            isSaving={updateChannel.isPending}
            error={updateChannel.error?.message ?? null}
            saved={updateChannel.isSuccess}
          />
        </section>
      ) : (
        <p className="text-sm text-text-muted">
          You don&apos;t have a channel yet. Set one up from{" "}
          <Link href={`/u/${user.userId}`} className="text-primary hover:underline">
            your profile
          </Link>
          .
        </p>
      )}
    </div>
  );
}
