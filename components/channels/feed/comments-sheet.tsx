"use client";

import { Dialog } from "@/components/ui/dialog";
import { VideoComments } from "@/components/channels/video-comments";
import type { VideoPost } from "@/types/api";

/** Phase C-1: comments in a bottom sheet; the post keeps playing behind it. */
export function CommentsSheet({ post, onClose, onCountChange }: { post: VideoPost; onClose: () => void; onCountChange: (delta: number) => void }) {
  return (
    <Dialog title="Comments" onClose={onClose} className="h-[70dvh] sm:h-[70vh]">
      <VideoComments videoId={post.videoId} onCountChange={onCountChange} />
    </Dialog>
  );
}
