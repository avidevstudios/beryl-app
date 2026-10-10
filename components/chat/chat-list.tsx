"use client";

import { useEffect } from "react";
import { useInView } from "react-intersection-observer";
import { MessageCircle } from "lucide-react";
import { ChatListItem } from "@/components/chat/chat-list-item";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { useChats } from "@/hooks/use-chats";

export function ChatList() {
  const query = useChats();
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
        title="Couldn't load your chats"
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
        icon={<MessageCircle className="h-8 w-8" aria-hidden="true" />}
        title="No chats yet"
        description="Search for someone by phone number or username to start a conversation."
      />
    );
  }

  return (
    <div>
      {items.map((chat) => (
        <ChatListItem key={chat.chatId} chat={chat} />
      ))}
      {query.hasNextPage && (
        <div ref={ref} className="flex justify-center py-4">
          {query.isFetchingNextPage && <Spinner className="h-5 w-5" />}
        </div>
      )}
    </div>
  );
}
