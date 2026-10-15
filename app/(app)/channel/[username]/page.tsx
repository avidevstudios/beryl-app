"use client";

import { use } from "react";
import { useRouter } from "next/navigation";
import { ChannelProfileCard } from "@/components/profile/channel-profile-card";
import { ChannelVideos } from "@/components/channels/channel-videos";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { useChannelProfile } from "@/hooks/use-channel-profile";
import { ApiError } from "@/lib/api-client";

export default function ChannelProfilePage(props: { params: Promise<{ username: string }> }) {
  const params = use(props.params);
  const router = useRouter();
  const { data, isLoading, error } = useChannelProfile(params.username);

  if (isLoading) {
    return (
      <div className="flex justify-center py-20">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  if (error || !data || !data.channelProfile) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <EmptyState
        titleAs="h1"
        title={notFound ? "Channel not found" : "Couldn't load this channel"}
        description={notFound ? "This username doesn't exist, or the account isn't reachable." : "Something went wrong. Try again."}
      />
    );
  }

  const { channelProfile } = data;

  return (
    <div className="mx-auto max-w-lg">
      <ChannelProfileCard
        channel={channelProfile}
        queryKeyToUpdate={["channel-profile", params.username]}
        variant="full"
        onMessage={() => router.push(`/chat/new?userId=${channelProfile.userId}`)}
      />
      {/* Phase 13b; C-1 adds photo posts and opens the feed at a post */}
      <ChannelVideos username={channelProfile.username} displayName={channelProfile.displayName} />
    </div>
  );
}
