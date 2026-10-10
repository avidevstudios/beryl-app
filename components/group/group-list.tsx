"use client";

import { useEffect } from "react";
import { useInView } from "react-intersection-observer";
import { Users } from "lucide-react";
import { GroupListItem } from "@/components/group/group-list-item";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { useGroups } from "@/hooks/use-groups";

export function GroupList() {
  const query = useGroups();
  const { ref, inView } = useInView();
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;

  useEffect(() => {
    if (inView && hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [inView, hasNextPage, isFetchingNextPage, fetchNextPage]);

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
        title="Couldn't load your groups"
        description="Something went wrong. Try again."
        action={
          <Button variant="secondary" size="sm" onClick={() => query.refetch()}>
            Retry
          </Button>
        }
      />
    );
  }

  const items = query.data?.pages.flatMap((page) => page.items) ?? [];

  if (items.length === 0) {
    return (
      <EmptyState
        icon={<Users className="h-8 w-8" aria-hidden="true" />}
        title="No groups yet"
        description="Create a group to start chatting with several people at once."
      />
    );
  }

  return (
    <div>
      {items.map((group) => (
        <GroupListItem key={group.groupId} group={group} />
      ))}
      {query.hasNextPage && (
        <div ref={ref} className="flex justify-center py-4">
          {query.isFetchingNextPage && <Spinner className="h-5 w-5" />}
        </div>
      )}
    </div>
  );
}
