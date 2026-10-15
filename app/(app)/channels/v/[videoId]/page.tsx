"use client";

import { use } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { VideoPlayer } from "@/components/channels/video-player";
import { useVideo } from "@/hooks/use-videos";

/** Phase 13b — a video's shared link (signed-in users only, via the app layout). */
export default function SharedVideoPage(props: { params: Promise<{ videoId: string }> }) {
  const params = use(props.params);
  const router = useRouter();
  const { data, isLoading } = useVideo(params.videoId);

  if (isLoading) {
    return (
      <div className="flex justify-center py-20">
        <h1 className="sr-only">Video</h1>
        <Spinner className="h-6 w-6" />
      </div>
    );
  }
  if (!data) return <EmptyState titleAs="h1" title="Video not available" description="It may have been deleted, or you can't see it." />;
  return (
    <>
      <h1 className="sr-only">Video by {data.video.channel.displayName}</h1>
      <VideoPlayer videos={[data.video]} startIndex={0} onClose={() => router.push("/channels")} />
    </>
  );
}
