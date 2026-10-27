"use client";

import { VerifiedNameBadge } from "@/components/profile/verified-name-badge";
import Link from "next/link";
import { Avatar } from "@/components/ui/avatar";
import { Spinner } from "@/components/ui/spinner";
import { PersonalProfileActions } from "@/components/profile/personal-profile-actions";
import { usePersonalProfile } from "@/hooks/use-personal-profile";
import type { PhoneSearchResult } from "@/types/api";

interface PersonalProfileResultProps {
  profile: NonNullable<PhoneSearchResult["profile"]>;
}

/**
 * Phone-discovered result. Per docs/architecture.md §1, phone discovery
 * resolves to the person directly. Phase 8: the action is no longer an
 * unconditional "Message" — the relationship is loaded from the personal
 * profile endpoint (same canMessage rule message sending uses), so this
 * shows Message when messaging is allowed, and Follow / Follow back
 * otherwise. The chat route still re-checks canMessage regardless.
 */
export function PersonalProfileResult({ profile }: PersonalProfileResultProps) {
  const { data, isLoading } = usePersonalProfile(profile.userId);

  return (
    <div className="flex items-center justify-between gap-3 rounded-lg p-3 hover:bg-surface-elevated">
      <Link href={`/u/${profile.userId}`} className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar src={profile.avatarUrl} name={profile.name} size="md" />
        <div className="min-w-0">
          <p className="truncate font-medium text-text">{profile.name}</p>
          <p className="truncate text-sm text-text-muted">@{profile.username}</p>
          {data?.profile?.verifiedName && <VerifiedNameBadge name={data.profile.verifiedName} />}
        </div>
      </Link>
      {isLoading ? (
        <Spinner />
      ) : data?.profile ? (
        <PersonalProfileActions
          profile={data.profile}
          queryKeyToUpdate={["personal-profile", profile.userId]}
          variant="compact"
        />
      ) : null}
    </div>
  );
}
