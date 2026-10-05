"use client";

import { useEffect, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { CallScreen } from "@/components/calls/call-screen";
import { CallController, type CallControllerDeps } from "@/lib/calls/call-controller";
import { onCallEvent } from "@/lib/calls/call-events";
import { callDeviceId } from "@/lib/calls/device-id";
import { getCallMedia } from "@/lib/calls/media";
import { api } from "@/lib/api-client";
import { useCurrentUser } from "@/hooks/use-current-user";
import {
  desktopNotificationsEnabled,
  desktopPermission,
  shouldShowDesktopNotification,
  showDesktopNotification,
} from "@/lib/notifications";
import { useCallStore, type CallActions } from "@/store/call-store";

/**
 * Phase 12b — mounted once in app/(app)/layout.tsx, so an incoming call
 * rings on any page and in every open tab. Owns this tab's CallController,
 * feeds it call events from user:{id} (forwarded by UserRealtime), and
 * shows the call screen while there's a call.
 */
export function CallManager({ deps }: { deps?: Partial<CallControllerDeps> }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const call = useCallStore((s) => s.call);
  const { data: me } = useCurrentUser();
  const selfIdRef = useRef<string | null>(null);
  selfIdRef.current = me?.user.userId ?? null;

  const controller = useMemo(
    () =>
      new CallController({
        api,
        deviceId: callDeviceId(),
        createPeerConnection: (config) => new RTCPeerConnection(config),
        getMedia: (type) => getCallMedia(type),
        sendBeacon: (url) => {
          if (typeof navigator !== "undefined" && navigator.sendBeacon) navigator.sendBeacon(url);
        },
        notifyIncoming: (incoming) => {
          const allowed = shouldShowDesktopNotification({
            tabHidden: typeof document !== "undefined" && document.visibilityState === "hidden",
            enabled: desktopNotificationsEnabled(),
            permission: desktopPermission(),
            muted: false,
            isOwn: false,
          });
          if (!allowed) return;
          showDesktopNotification(
            {
              title: incoming.peer.name,
              body: incoming.type === "video" ? "Incoming video call" : "Incoming voice call",
              tag: `call:${incoming.callId}`,
              href: null, // clicking focuses this tab, where it's ringing
              icon: incoming.peer.avatarUrl,
            },
            (href) => router.push(href)
          );
        },
        onFinished: () => {
          void queryClient.invalidateQueries({ queryKey: ["calls"] });
          void queryClient.invalidateQueries({ queryKey: ["notifications"] });
        },
        selfId: () => selfIdRef.current,
        // Phase 12c: the group's "Ongoing call" banner and the chats list's call indicator.
        onGroupCallState: (groupId) => {
          void queryClient.invalidateQueries({ queryKey: ["group-call", groupId] });
          void queryClient.invalidateQueries({ queryKey: ["inbox"] });
        },
        ...deps,
      }),
    // One controller per mounted manager; deps are only injected by tests.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    const actions: CallActions = {
      startCall: (peer, type) => controller.startCall(peer, type),
      startGroupCall: (group, type) => controller.startGroupCall(group, type),
      joinGroupCall: (summary) => controller.joinGroupCall(summary),
      accept: () => controller.accept(),
      decline: () => controller.decline(),
      hangUp: () => controller.hangUp(),
      toggleMute: () => controller.toggleMute(),
      toggleCamera: () => controller.toggleCamera(),
      dismiss: () => controller.dismiss(),
    };
    useCallStore.getState().setActions(actions);
    const stopListening = onCallEvent((event, payload) => controller.handleEvent(event, payload));
    const onPageHide = () => controller.handlePageHide();
    window.addEventListener("pagehide", onPageHide);
    void controller.restore();

    return () => {
      stopListening();
      window.removeEventListener("pagehide", onPageHide);
      useCallStore.getState().setActions(null);
      controller.dispose();
    };
  }, [controller]);

  const actions = useCallStore((s) => s.actions);
  if (!call || !actions) return null;
  return <CallScreen call={call} actions={actions} />;
}
