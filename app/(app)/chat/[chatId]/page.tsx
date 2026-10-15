"use client";

import { use } from "react";
import { useChatMetadata } from "@/hooks/use-chat-metadata";
import { ChatWindow } from "@/components/chat/chat-window";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { ApiError } from "@/lib/api-client";

export default function ChatPage(props: { params: Promise<{ chatId: string }> }) {
  const params = use(props.params);
  const { data, isLoading, error } = useChatMetadata(params.chatId);

  if (isLoading) {
    return (
      <div className="flex h-[calc(100vh-3.5rem)] items-center justify-center">
        <h1 className="sr-only">Chat</h1>
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  if (error || !data) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <EmptyState
        titleAs="h1"
        title={notFound ? "Chat not found" : "Couldn't load this chat"}
        description={
          notFound ? "This conversation doesn't exist, or you don't have access to it." : "Something went wrong. Try again."
        }
      />
    );
  }

  return <ChatWindow chatId={data.chatId} otherUser={data.otherUser} canMessage={data.canMessage} />;
}
