"use client";

import { useEffect, type ReactNode } from "react";
import { useInView } from "react-intersection-observer";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonList } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { PostCard } from "@/components/community/post-card";
import type { CommunityPostPage } from "@/types/api";
import type {
  InfiniteData,
  UseInfiniteQueryResult,
} from "@tanstack/react-query";

interface PostListProps {
  query: UseInfiniteQueryResult<InfiniteData<CommunityPostPage>>;
  showCommunity?: boolean;
  empty: {
    icon?: ReactNode;
    title: string;
    description: string;
    action?: ReactNode;
  };
  label: string;
}

/** Phase C-2: an infinite list of posts with loading, error and empty states. */
export function PostList({
  query,
  showCommunity,
  empty,
  label,
}: PostListProps) {
  const { ref, inView } = useInView();
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    if (inView && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [inView, hasNextPage, isFetchingNextPage, fetchNextPage]);

  if (query.isLoading) return <SkeletonList rows={5} label="Loading posts" />;
  if (query.isError)
    return (
      <EmptyState
        title="Couldn't load posts"
        description="Check your connection and try again."
        action={
          <Button variant="secondary" onClick={() => void query.refetch()}>
            Try again
          </Button>
        }
      />
    );
  const posts = query.data?.pages.flatMap((p) => p.items) ?? [];
  if (posts.length === 0)
    return (
      <EmptyState
        icon={empty.icon}
        title={empty.title}
        description={empty.description}
        action={empty.action}
      />
    );
  return (
    <div role="feed" aria-label={label} aria-busy={isFetchingNextPage}>
      {posts.map((post) => (
        <PostCard
          key={post.entryId}
          post={post}
          showCommunity={showCommunity}
        />
      ))}
      {hasNextPage && (
        <div ref={ref} className="flex justify-center py-6">
          {isFetchingNextPage && (
            <Spinner className="h-5 w-5" label="Loading more posts" />
          )}
        </div>
      )}
    </div>
  );
}
