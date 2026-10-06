"use client";

import { useRouter } from "next/navigation";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { VideoPlayer } from "@/components/channels/video-player";
import { useVideo } from "@/hooks/use-videos";

/** Phase 13b — a video's shared link (signed-in users only, via the app layout). */
export default function SharedVideoPage({ params }: { params: { videoId: string } }) {
  const router = useRouter();
  const { data, isLoading } = useVideo(params.videoId);

  if (isLoading) {
    return (
      <div className="flex justify-center py-20">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }
  if (!data) return <EmptyState title="Video not available" description="It may have been deleted, or you can't see it." />;
  return <VideoPlayer videos={[data.video]} startIndex={0} onClose={() => router.push("/channels")} />;
}
