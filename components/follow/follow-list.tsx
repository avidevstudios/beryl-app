"use client";

import { useEffect, useMemo, useState } from "react";
import { useInView } from "react-intersection-observer";
import { Users } from "lucide-react";
import { FollowListItem } from "@/components/follow/follow-list-item";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { useFollowersList, useFollowingList } from "@/hooks/use-follow-list";
import { cn } from "@/lib/utils";

interface FollowListProps {
  userId: string;
  kind: "followers" | "following";
}

type Filter = "all" | "friends";

export function FollowList({ userId, kind }: FollowListProps) {
  const [filter, setFilter] = useState<Filter>("all");
  const followers = useFollowersList(kind === "followers" ? userId : "");
  const following = useFollowingList(kind === "following" ? userId : "");
  const query = kind === "followers" ? followers : following;
  const listQueryKey = [kind, userId] as const;

  const { ref, inView } = useInView();
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    if (inView && hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [inView, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const items = useMemo(() => {
    const all = query.data?.pages.flatMap((page) => page.items) ?? [];
    return filter === "friends" ? all.filter((item) => item.relationship.isFriend) : all;
  }, [query.data, filter]);

  if (query.isLoading) {
    return (
      <div className="flex justify-center py-10">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  if (query.isError) {
    return (
      <EmptyState
        title="Couldn't load this list"
        description="Something went wrong. Try again."
        action={
          <Button variant="secondary" size="sm" onClick={() => query.refetch()}>
            Retry
          </Button>
        }
      />
    );
  }

  return (
    <div>
      <div className="mb-2 flex gap-2 px-3 pt-3" role="tablist" aria-label="Filter list">
        {(["all", "friends"] as const).map((f) => (
          <button
            key={f}
            type="button"
            role="tab"
            aria-selected={filter === f}
            onClick={() => setFilter(f)}
            className={cn(
              "rounded-full px-3 py-1 text-sm font-medium",
              filter === f ? "bg-primary text-primary-foreground" : "bg-surface-elevated text-text-muted"
            )}
          >
            {f === "all" ? "All" : "Friends"}
          </button>
        ))}
      </div>

      {items.length === 0 ? (
        <EmptyState
          icon={<Users className="h-8 w-8" aria-hidden="true" />}
          title={filter === "friends" ? "No friends here yet" : kind === "followers" ? "No followers yet" : "Not following anyone yet"}
          description={filter === "friends" ? "Friends are people who follow each other back." : undefined}
        />
      ) : (
        <div>
          {items.map((item) => (
            <FollowListItem key={item.userId} item={item} listQueryKey={listQueryKey} />
          ))}
        </div>
      )}

      {query.hasNextPage && (
        <div ref={ref} className="flex justify-center py-4">
          {query.isFetchingNextPage && <Spinner className="h-5 w-5" />}
        </div>
      )}
    </div>
  );
}
