"use client";

import { useCallback, useEffect, useRef } from "react";
import { BRAND } from "@/lib/brand";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useRealtimeChannel } from "@/hooks/use-realtime-channel";
import { api } from "@/lib/api-client";
import {
  describeNotification,
  desktopNotificationsEnabled,
  desktopPermission,
  shouldShowDesktopNotification,
  showDesktopNotification,
} from "@/lib/notifications";
import { CALL_EVENT_NAMES, emitCallEvent } from "@/lib/calls/call-events";
import type { AppNotification, InboxUpdate } from "@/types/api";

const LIST_REFRESH_DEBOUNCE_MS = 300;
/** A typing signal without a follow-up "stopped" expires after this long. */
const TYPING_TTL_MS = 6_000;

type TypingMap = Record<string, number>; // chatId -> expiresAt

const TYPING_KEY = ["inbox-typing"];

/** Which private chats in the list show "typing…" right now (fed by user:{id} inbox:typing). */
export function useInboxTyping(): TypingMap {
  const { data } = useQuery<TypingMap>({
    queryKey: TYPING_KEY,
    queryFn: () => ({}),
    initialData: {},
    staleTime: Infinity,
  });
  return data;
}

/**
 * Phase 11 — the signed-in user's private topic user:{userId}, joined once
 * for the whole app (mounted in app/(app)/layout.tsx):
 * - inbox:update → refresh the unified list (debounced; no polling), and for
 *   a new message from someone else: acknowledge delivery (Phase 10 ticks)
 *   and maybe show a desktop notification.
 * - inbox:typing → "typing…" in the list.
 * - notification:new → refresh the bell, and maybe a desktop notification.
 * - call:* (Phase 12b) → forwarded to the CallManager (lib/calls/call-events.ts).
 * Desktop notifications only fire when the tab is hidden, the user opted
 * in, permission is granted, and the conversation isn't muted.
 */
export function UserRealtime() {
  const { data } = useCurrentUser();
  const viewerId = data?.user.userId ?? null;
  const queryClient = useQueryClient();
  const router = useRouter();
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const timers = typingTimers.current;
    return () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      for (const t of timers.values()) clearTimeout(t);
    };
  }, []);

  const refreshLists = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = null;
      void queryClient.invalidateQueries({ queryKey: ["inbox"] });
      void queryClient.invalidateQueries({ queryKey: ["chats"] });
      void queryClient.invalidateQueries({ queryKey: ["groups"] });
    }, LIST_REFRESH_DEBOUNCE_MS);
  }, [queryClient]);

  const setTyping = useCallback(
    (chatId: string, isTyping: boolean) => {
      const existing = typingTimers.current.get(chatId);
      if (existing) clearTimeout(existing);
      typingTimers.current.delete(chatId);
      queryClient.setQueryData<TypingMap>(TYPING_KEY, (prev = {}) => {
        const next = { ...prev };
        if (isTyping) next[chatId] = Date.now() + TYPING_TTL_MS;
        else delete next[chatId];
        return next;
      });
      if (isTyping) {
        typingTimers.current.set(
          chatId,
          setTimeout(() => setTyping(chatId, false), TYPING_TTL_MS)
        );
      }
    },
    [queryClient]
  );

  const tabHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

  useRealtimeChannel(viewerId ? `user:${viewerId}` : null, {
    "inbox:update": (payload) => {
      const update = payload as InboxUpdate;
      refreshLists();
      const message = update.message;
      if (update.reason !== "message" || !message) return;
      const isOwn = message.senderId === viewerId;
      if (!isOwn) {
        if (update.kind === "chat") setTyping(update.id, false);
        // The message reached this device: delivered (Phase 10 ticks), even if its chat isn't open.
        const base = update.kind === "chat" ? "chats" : "groups";
        void api.post(`/api/${base}/${update.id}/delivered`, { messageIds: [message.messageId] }).catch(() => {});
      }
      if (
        shouldShowDesktopNotification({
          tabHidden: tabHidden(),
          enabled: desktopNotificationsEnabled(),
          permission: desktopPermission(),
          muted: message.muted,
          isOwn,
        })
      ) {
        showDesktopNotification(
          {
            title: message.conversationName,
            body: update.kind === "group" ? `${message.senderName}: ${message.preview}` : message.preview,
            tag: `${update.kind}:${update.id}`,
            href: update.kind === "chat" ? `/chat/${update.id}` : `/groups/${update.id}`,
          },
          (href) => router.push(href)
        );
      }
    },
    "inbox:typing": (payload) => {
      const p = payload as { kind: "chat"; id: string; isTyping: boolean };
      setTyping(p.id, p.isTyping);
    },
    // Phase 12b: calls ride the same topic; the CallManager handles them.
    ...Object.fromEntries(CALL_EVENT_NAMES.map((event) => [event, (payload: unknown) => emitCallEvent(event, payload)])),
    "notification:new": (payload) => {
      const n = payload as AppNotification & { muted?: boolean };
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      if (
        shouldShowDesktopNotification({
          tabHidden: tabHidden(),
          enabled: desktopNotificationsEnabled(),
          permission: desktopPermission(),
          muted: Boolean(n.muted),
          isOwn: false,
        })
      ) {
        const { actorName, action } = describeNotification(n);
        showDesktopNotification(
          { title: BRAND.name, body: `${actorName} ${action}`, tag: `notification:${n.notificationId}`, href: n.href, icon: n.actor?.avatarUrl },
          (href) => router.push(href)
        );
      }
    },
  });

  return null;
}
