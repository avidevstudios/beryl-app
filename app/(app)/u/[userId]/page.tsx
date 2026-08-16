"use client";

import { useRouter } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { usePersonalProfile } from "@/hooks/use-personal-profile";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";

export default function PersonalProfilePage({ params }: { params: { userId: string } }) {
  const router = useRouter();
  const { data, isLoading, error } = usePersonalProfile(params.userId);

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
      </div>
      {profile.bio && <p className="max-w-sm text-sm text-text">{profile.bio}</p>}
      {profile.lastSeenAt && (
        <p className="text-xs text-text-muted">
          {profile.isOnline ? "Online now" : `Last seen ${new Date(profile.lastSeenAt).toLocaleString()}`}
        </p>
      )}
      {!profile.relationship.isSelf && profile.relationship.canMessage && (
        <button
          type="button"
          onClick={() => router.push(`/chat/new?userId=${profile.userId}`)}
          className={cn(buttonVariants({ variant: "primary", size: "md" }), "mt-2")}
        >
          <MessageCircle className="h-4 w-4" /> Message
        </button>
      )}
    </div>
  );
}
