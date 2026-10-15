"use client";

import { ShareLinkSheet } from "@/components/share/share-link-sheet";
import { useShareVideo } from "@/hooks/use-videos";
import { postShareUrl } from "@/lib/channel-config";
import type { VideoPost } from "@/types/api";

interface ShareSheetProps {
  post: VideoPost;
  onClose: () => void;
  /** The new share count once a share went through. */
  onShared: (shareCount: number) => void;
}

/** Phase C-1: share a Channels post. Each person's shares of a post count once (server side). */
export function ShareSheet({ post, onClose, onShared }: ShareSheetProps) {
  const share = useShareVideo();
  return (
    <ShareLinkSheet
      url={postShareUrl(post.videoId)}
      title={`${post.channel.displayName} on Beryl`}
      text={post.caption}
      onClose={onClose}
      onShared={() => share.mutate(post.videoId, { onSuccess: (r) => onShared(r.shareCount) })}
    />
  );
}
