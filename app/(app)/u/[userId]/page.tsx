"use client";

import { VerifiedNameBadge } from "@/components/profile/verified-name-badge";
import { use } from "react";
import Link from "next/link";
import { ChevronRight, Settings } from "lucide-react";
import { TopBar, backButtonClass } from "@/components/ui/top-bar";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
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
  const self = profile.relationship.isSelf;

  // Phase UI: the Profile design: top bar, a centred 88 px avatar (teal ring when online), name, handle, bio, links, then the actions.
  return (
    <div className="mx-auto flex w-full max-w-lg flex-col px-gutter pb-8 pt-6">
      <TopBar
        title="Profile"
        backHref="/chat"
        backLabel="Back to chats"
        actions={
          self ? (
            <Link href="/settings" aria-label="Settings" className={backButtonClass}>
              <Settings className="h-5 w-5" aria-hidden="true" />
            </Link>
          ) : undefined
        }
      />
      <div className="mt-[22px] flex flex-col items-center text-center">
        <Avatar src={profile.avatarUrl} name={profile.name} size="xl" className="h-[88px] w-[88px]" ring={profile.isOnline === true} />
        <h1 className="mt-3.5 text-[22px] font-extrabold text-text">{profile.name}</h1>
        <p className="mt-0.5 text-[13px] text-text-muted">@{profile.username}</p>
        {profile.verifiedName && <VerifiedNameBadge name={profile.verifiedName} />}
        {profile.bio && <p className="mt-2.5 max-w-[280px] text-sm leading-normal text-text-2">{profile.bio}</p>}
        {profile.lastSeenAt && (
          <p className={cn("mt-1.5 text-xs", profile.isOnline ? "text-accent-text" : "text-text-muted")}>
            {profile.isOnline ? "Online now" : `Last seen ${new Date(profile.lastSeenAt).toLocaleString()}`}
          </p>
        )}
      </div>

      <div className="mt-[18px] grid grid-cols-2 gap-2.5">
        {[
          { href: `/u/${profile.userId}/followers`, label: "Followers" },
          { href: `/u/${profile.userId}/following`, label: "Following" },
        ].map((t) => (
          <Link key={t.label} href={t.href} className="flex min-h-[52px] items-center justify-center gap-1.5 rounded-[16px] border border-border bg-surface text-sm font-bold text-text hover:bg-surface-raised">
            {t.label} <ChevronRight className="h-4 w-4 text-text-muted" aria-hidden="true" />
          </Link>
        ))}
      </div>

      {/* Phase 8: Follow / Following / Friends / Blocked + Message (only when canMessage allows). */}
      <div className="mt-3 flex flex-wrap items-center justify-center gap-2.5">
        {self ? (
          <Link href="/settings/profile" className={cn(buttonVariants({ variant: "light", size: "lg" }), "flex-1")}>
            Edit profile
          </Link>
        ) : null}
        <PersonalProfileActions profile={profile} queryKeyToUpdate={["personal-profile", params.userId]} />
        {/* Phase W-2: tip this person, straight to their wallet. */}
        {!self && !profile.relationship.isBlocked && <TipButton variant="button" target={{ type: "profile", id: profile.userId }} name={profile.name} />}
      </div>
      {self && me && (
        <div className="mt-4">
          <AccountSetupCard me={me} />
        </div>
      )}
      {/* Phase 14 */}
      {!self && !profile.relationship.isBlocked && (
        <div className="mt-4 flex justify-center">
          <BlockUserButton userId={profile.userId} name={profile.name} />
        </div>
      )}
    </div>
  );
}
