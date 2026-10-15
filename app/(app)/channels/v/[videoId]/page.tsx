"use client";

import { use } from "react";
import Link from "next/link";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { ChannelsFeed } from "@/components/channels/feed/channels-feed";
import { useVideo } from "@/hooks/use-videos";

/** Phase C-1: a shared post link opens the Channels feed at that post, then carries on with Explore. */
export default function SharedPostPage(props: { params: Promise<{ videoId: string }> }) {
  const params = use(props.params);
  const { data, isLoading } = useVideo(params.videoId);

  if (isLoading) {
    return (
      <div className="dark overlay-dark flex h-dvh items-center justify-center bg-black">
        <h1 className="sr-only">Post</h1>
        <Spinner className="h-6 w-6" label="Loading post" />
      </div>
    );
  }
  if (!data) {
    return (
      <EmptyState
        titleAs="h1"
        title="Post not available"
        description="It may have been deleted, or you can't see it."
        action={
          <Link href="/channels" className={buttonVariants({ variant: "secondary" })}>
            Go to Channels
          </Link>
        }
      />
    );
  }
  return <ChannelsFeed firstPost={data.video} />;
}
