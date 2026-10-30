"use client";

import { VerifiedNameBadge } from "@/components/profile/verified-name-badge";
import { use } from "react";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { PersonalProfileActions } from "@/components/profile/personal-profile-actions";
import { AccountSetupCard } from "@/components/profile/account-setup-card";
import { BlockUserButton } from "@/components/settings/block-user-button";
import { TipButton } from "@/components/beryva/creator/tip-button";
import { usePersonalProfile } from "@/hooks/use-personal-profile";
import { useCurrentUser } from "@/hooks/use-current-user";
import { ApiError } from "@/lib/api-client";

export default function PersonalProfilePage(props: { params: Promise<{ userId: string }> }) {
  const params = use(props.params);
  const { data, isLoading, error } = usePersonalProfile(params.userId);
  const { data: me } = useCurrentUser();

  if (isLoading) {
    return (
      <div className="flex justify-center py-20">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  if (error || !data || !data.profile) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <EmptyState
        titleAs="h1"
        title={notFound ? "Profile not found" : "Couldn't load this profile"}
        description={notFound ? "This person isn't reachable." : "Something went wrong. Try again."}
      />
    );
  }

  const { profile } = data;

  return (
    <div className="mx-auto flex max-w-lg flex-col items-center gap-3 px-6 py-10 text-center">
      <Avatar src={profile.avatarUrl} name={profile.name} size="xl" online={profile.isOnline} />
      <div>
        <h1 className="text-xl font-semibold text-text">{profile.name}</h1>
        <p className="text-text-muted">@{profile.username}</p>
        {profile.verifiedName && <VerifiedNameBadge name={profile.verifiedName} />}
      </div>
      {profile.bio && <p className="max-w-sm text-sm text-text">{profile.bio}</p>}
      {profile.lastSeenAt && (
        <p className="text-xs text-text-muted">
          {profile.isOnline ? "Online now" : `Last seen ${new Date(profile.lastSeenAt).toLocaleString()}`}
        </p>
      )}
      {/* Phase 8: Follow / Following / Friends / Blocked + Message (only when canMessage allows). */}
      <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
        <PersonalProfileActions profile={profile} queryKeyToUpdate={["personal-profile", params.userId]} />
        {/* Phase W-2: tip this person, straight to their wallet. */}
        {!profile.relationship.isSelf && !profile.relationship.isBlocked && <TipButton variant="button" target={{ type: "profile", id: profile.userId }} name={profile.name} />}
      </div>
      {profile.relationship.isSelf && me && <AccountSetupCard me={me} />}
      {/* Phase 14 */}
      {!profile.relationship.isSelf && !profile.relationship.isBlocked && (
        <BlockUserButton userId={profile.userId} name={profile.name} />
      )}
    </div>
  );
}
