"use client";

import { useState } from "react";
import Link from "next/link";
import { backButtonClass } from "@/components/ui/top-bar";
import { ChevronLeft, MessageCircle } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonList } from "@/components/ui/skeleton";
import { buttonVariants } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { PostCard } from "@/components/community/post-card";
import { PostComposer } from "@/components/community/post-composer";
import { usePostThread } from "@/hooks/use-communities";
import { useCurrentUser } from "@/hooks/use-current-user";

/**
 * Phase C-2: a post on its own page: the posts above it (if it's a reply),
 * the post itself, a reply box for members, then every reply below it as a
 * thread (replies to replies are indented).
 */
export function PostThread({ postId, slug }: { postId: string; slug: string }) {
  const thread = usePostThread(postId);
  const me = useCurrentUser();
  const [replying, setReplying] = useState(false);

  return (
    <div className="mx-auto min-h-dvh w-full max-w-[600px] border-border pb-16 sm:border-x-hairline">
      <div className="sticky top-0 z-raised flex h-14 items-center gap-2 bg-bg px-2">
        <Link
          href={`/channels/c/${slug}`}
          aria-label="Back to the community"
          className={backButtonClass}
        >
          <ChevronLeft className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
        </Link>
        <h1 className="text-section text-text">Post</h1>
      </div>

      {thread.isLoading ? (
        <SkeletonList rows={4} label="Loading the post" />
      ) : !thread.data ? (
        <EmptyState
          titleAs="h2"
          title="This post isn't available"
          description="It may have been deleted, or you can't see this community."
          action={
            <Link
              href="/channels/community"
              className={buttonVariants({ variant: "secondary" })}
            >
              Go to Community
            </Link>
          }
        />
      ) : (
        <>
          {thread.data.ancestors.map((p) => (
            <PostCard key={p.postId} post={p} />
          ))}
          <PostCard post={thread.data.post} focused />
          {thread.data.post.canInteract && (
            <button
              type="button"
              onClick={() => setReplying(true)}
              className="flex min-h-[64px] w-full items-center gap-3 border-b-hairline border-border px-gutter text-left text-text-muted hover:bg-surface/50"
            >
              {me.data?.user && (
                <Avatar
                  src={me.data.user.avatarUrl}
                  name={me.data.user.name}
                  size="md"
                />
              )}
              <span className="flex-1">Post your reply</span>
              <span className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-on-accent">
                Reply
              </span>
            </button>
          )}
          <section aria-label="Replies">
            {thread.data.replies.length === 0 ? (
              <EmptyState
                icon={<MessageCircle aria-hidden="true" />}
                title="No replies yet"
                description={
                  thread.data.post.canInteract
                    ? "Be the first to reply."
                    : "Members can reply."
                }
              />
            ) : (
              thread.data.replies.map((r) => (
                <PostCard key={r.postId} post={r} depth={r.depth - 1} />
              ))
            )}
          </section>
          {replying && (
            <PostComposer
              communityId={thread.data.post.community.communityId}
              communityName={thread.data.post.community.name}
              replyTo={{
                postId: thread.data.post.postId,
                username: thread.data.post.author.username,
                text: thread.data.post.text,
              }}
              onClose={() => setReplying(false)}
            />
          )}
        </>
      )}
    </div>
  );
}
