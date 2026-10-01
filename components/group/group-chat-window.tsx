"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useInView } from "react-intersection-observer";
import { ArrowLeft, Info } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { MessageBubble, type MessageStatus } from "@/components/chat/message-bubble";
import { MessageComposer } from "@/components/chat/message-composer";
import { TypingIndicator } from "@/components/chat/typing-indicator";
import { useGroupInfo, useGroupMembers } from "@/hooks/use-groups";
import { useGroupMessages, useSendGroupMessage, useMarkGroupRead } from "@/hooks/use-group-messages";
import { useGroupRealtime } from "@/hooks/use-group-realtime";
import { useCurrentUser } from "@/hooks/use-current-user";
import { MEDIA_KIND_LABELS } from "@/lib/media-config";
import type { UploadedAssetRef } from "@/types/media";
import type { GroupMessageView } from "@/types/api";

interface GroupChatWindowProps {
  groupId: string;
}

interface PendingMessage {
  clientTempId: string;
  text: string;
  createdAt: string;
  status: MessageStatus;
}

/**
 * Mirrors ChatWindow (Phase 5) closely — same local-state merge strategy
 * for history + live + pending messages, same reasoning for why (see
 * that file's comment). The real differences here are group-specific:
 * sender-name labels (multiple possible senders, not just "the other
 * person"), a member-name lookup for those labels, and canSendMessages
 * coming from GroupInfo instead of a 1:1 relationship check.
 */
export function GroupChatWindow({ groupId }: GroupChatWindowProps) {
  const { data: currentUser } = useCurrentUser();
  const viewerId = currentUser?.user.userId;

  const { data: info, isLoading: infoLoading } = useGroupInfo(groupId);
  const { data: membersData } = useGroupMembers(groupId);
  const history = useGroupMessages(groupId);
  const sendMutation = useSendGroupMessage(groupId);
  const markReadMutation = useMarkGroupRead(groupId);

  const [liveMessages, setLiveMessages] = useState<Map<string, GroupMessageView>>(new Map());
  const [pending, setPending] = useState<Map<string, PendingMessage>>(new Map());
  const [typingUserIds, setTypingUserIds] = useState<Set<string>>(new Set());
  const [readByOthers, setReadByOthers] = useState<Set<string>>(new Set());
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const nameByUserId = useMemo(() => {
    const map = new Map<string, string>();
    for (const member of membersData?.members ?? []) {
      map.set(member.userId, member.name);
    }
    return map;
  }, [membersData]);

  useGroupRealtime({
    groupId,
    onNewMessage: (message) => {
      if (message.senderId === viewerId) return;
      setLiveMessages((prev) => {
        if (prev.has(message.messageId)) return prev;
        const next = new Map(prev);
        next.set(message.messageId, message);
        return next;
      });
      markReadMutation.mutate();
    },
    onRead: (userId) => {
      if (userId !== viewerId) setReadByOthers((prev) => new Set(prev).add(userId));
    },
    onTyping: (userId, isTyping) => {
      if (userId === viewerId) return;
      setTypingUserIds((prev) => {
        const next = new Set(prev);
        if (isTyping) next.add(userId);
        else next.delete(userId);
        return next;
      });
    },
  });

  useEffect(() => {
    if (groupId) markReadMutation.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId]);

  const { ref: topRef, inView: topInView } = useInView();
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = history;
  useEffect(() => {
    if (topInView && hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [topInView, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const historyOldestFirst = useMemo(() => {
    const pages = history.data?.pages ?? [];
    return [...pages].reverse().flatMap((page) => [...page.items].reverse());
  }, [history.data]);

  const combined = useMemo(() => {
    const seen = new Set(historyOldestFirst.map((m) => m.messageId));
    const live = Array.from(liveMessages.values())
      .filter((m) => !seen.has(m.messageId))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return [...historyOldestFirst, ...live];
  }, [historyOldestFirst, liveMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [combined.length, pending.size]);

  const handleSend = (text: string, attachments?: UploadedAssetRef[]) => {
    const clientTempId = `pending-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    // Pending bubbles show a label for media ("📷 Photo") until the server
    // returns the verified attachment — the optimistic entry never holds a URL.
    const firstAttachment = attachments?.[0];
    const pendingText = firstAttachment
      ? [MEDIA_KIND_LABELS[firstAttachment.kind], text].filter(Boolean).join(" · ")
      : text;
    setPending((prev) =>
      new Map(prev).set(clientTempId, {
        clientTempId,
        text: pendingText,
        createdAt: new Date().toISOString(),
        status: "pending",
      })
    );

    sendMutation.mutate(attachments ? { text, attachments } : text, {
      onSuccess: (result) => {
        setPending((prev) => {
          const next = new Map(prev);
          next.delete(clientTempId);
          return next;
        });
        setLiveMessages((prev) => {
          if (prev.has(result.message.messageId)) return prev;
          const next = new Map(prev);
          next.set(result.message.messageId, result.message);
          return next;
        });
      },
      onError: () => {
        setPending((prev) => {
          const next = new Map(prev);
          const entry = next.get(clientTempId);
          if (entry) next.set(clientTempId, { ...entry, status: "failed" });
          return next;
        });
      },
    });
  };

  if (infoLoading || history.isLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  if (!info) {
    return <EmptyState title="Couldn't load this group" description="Something went wrong. Try again." />;
  }

  const typingNames = Array.from(typingUserIds)
    .map((id) => nameByUserId.get(id))
    .filter((name): name is string => Boolean(name));

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col">
      <header className="flex items-center gap-3 border-b border-border p-3">
        <Link href="/groups" className="md:hidden" aria-label="Back to groups">
          <ArrowLeft className="h-5 w-5 text-text" />
        </Link>
        <Link href={`/groups/${groupId}/info`} className="flex flex-1 items-center gap-3">
          <Avatar src={info.avatarUrl} name={info.name} size="sm" />
          <div>
            <p className="font-medium text-text">{info.name}</p>
            <p className="text-xs text-text-muted">
              {typingNames.length > 0 ? `${typingNames.join(", ")} typing…` : `${info.memberCount} members`}
            </p>
          </div>
        </Link>
        <Link href={`/groups/${groupId}/info`} aria-label="Group info">
          <Info className="h-5 w-5 text-text-muted" />
        </Link>
      </header>

      <div className="flex-1 overflow-y-auto p-3">
        {history.hasNextPage && (
          <div ref={topRef} className="flex justify-center py-2">
            {history.isFetchingNextPage && <Spinner className="h-4 w-4" />}
          </div>
        )}

        {combined.length === 0 && pending.size === 0 ? (
          <EmptyState title="No messages yet" description="Say hello 👋" />
        ) : (
          <div className="flex flex-col gap-2">
            {combined.map((message) => (
              <MessageBubble
                key={message.messageId}
                message={message}
                isMine={message.senderId === viewerId}
                status="sent"
                isReadByOther={readByOthers.size > 0}
                senderName={message.senderId === viewerId ? undefined : nameByUserId.get(message.senderId)}
              />
            ))}
            {Array.from(pending.values()).map((p) => (
              <MessageBubble
                key={p.clientTempId}
                message={{ text: p.text, createdAt: p.createdAt }}
                isMine
                status={p.status}
              />
            ))}
          </div>
        )}
        {typingNames.length > 0 && <TypingIndicator />}
        <div ref={bottomRef} />
      </div>

      <MessageComposer
        chatId={groupId}
        typingEndpoint={`/api/groups/${groupId}/typing`}
        onSend={handleSend}
        uploadContext={{ purpose: "group_message", targetId: groupId }}
        disabled={!info.canSendMessages}
        disabledReason="Only admins can send messages in this group."
      />
    </div>
  );
}
