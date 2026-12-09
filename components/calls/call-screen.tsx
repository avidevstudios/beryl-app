"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff, X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { GroupCallGrid } from "@/components/calls/group-call-grid";
import { cn } from "@/lib/utils";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import type { CallActions, CallUiState } from "@/store/call-store";

export function formatCallDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(h > 0 ? 2 : 1, "0");
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

function useElapsed(since: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);
  return since === null ? 0 : Math.max(0, (now - since) / 1000);
}

/** Binds a MediaStream to a <video>/<audio> element. */
function useStream<T extends HTMLMediaElement>(stream: MediaStream | null) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
  }, [stream]);
  return ref;
}

function statusLine(call: CallUiState, elapsed: number): string {
  if (call.group) {
    // Phase 12c
    switch (call.phase) {
      case "incoming":
        return `${call.peer.name} started a group ${call.type} call`;
      case "outgoing":
      case "connecting":
        return "Joining…";
      case "active":
        return call.participants.length === 0
          ? `Waiting for others… · ${formatCallDuration(elapsed)}`
          : `${call.participants.length + 1} in call · ${formatCallDuration(elapsed)}`;
      case "ended":
        return call.endLabel ?? "Call ended";
    }
  }
  switch (call.phase) {
    case "outgoing":
      return call.callId ? "Ringing…" : "Calling…";
    case "incoming":
      return call.type === "video" ? "Incoming video call" : "Incoming voice call";
    case "connecting":
      return "Connecting…";
    case "active":
      return call.connection === "reconnecting" ? "Reconnecting…" : formatCallDuration(elapsed);
    case "ended":
      return call.endLabel ?? "Call ended";
  }
}

function RoundButton({
  label,
  onClick,
  tone = "neutral",
  children,
}: {
  label: string;
  onClick: () => void;
  tone?: "neutral" | "danger" | "accept" | "active";
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        className={cn(
          "flex h-[58px] w-[58px] items-center justify-center rounded-full transition focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70",
          tone === "danger" && "bg-[#e5485d] text-white hover:bg-[#d23b50]",
          tone === "accept" && "bg-accent text-on-accent hover:bg-accent-hover",
          tone === "neutral" && "border border-line/20 bg-surface/90 text-white hover:bg-surface-raised",
          tone === "active" && "bg-light text-on-accent hover:bg-white"
        )}
      >
        {children}
      </button>
      <span className="text-xs text-light" aria-hidden="true">
        {label}
      </span>
    </div>
  );
}

interface CallScreenProps {
  call: CallUiState;
  actions: Pick<CallActions, "accept" | "decline" | "hangUp" | "toggleMute" | "toggleCamera" | "dismiss">;
}

/**
 * Phase 12b — the call screens from docs/design (mockup-2 "Call screens",
 * mockup-3 "Call screens (flow)"): outgoing, incoming, in-call voice and
 * in-call video. A full-screen overlay above every page.
 */
export function CallScreen({ call, actions }: CallScreenProps) {
  const elapsed = useElapsed(call.phase === "active" ? call.connectedAt : null);
  const remoteVideo = useStream<HTMLVideoElement>(call.remoteStream);
  const remoteAudio = useStream<HTMLAudioElement>(call.remoteStream);
  const localVideo = useStream<HTMLVideoElement>(call.localStream);

  const inCall = call.phase === "connecting" || call.phase === "active";
  const groupGrid = Boolean(call.group) && call.phase === "active";
  const showVideo = call.type === "video" && inCall && !call.group;
  const hasLocalVideo = Boolean(call.localStream?.getVideoTracks().length);
  const dialogRef = useFocusTrap<HTMLDivElement>({ focusContainer: true });

  // Escape only closes the "call ended" screen; it never ends or declines a live call.
  const { dismiss } = actions;
  const ended = call.phase === "ended";
  useEffect(() => {
    if (!ended) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismiss();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [ended, dismiss]);

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={
        call.group
          ? `Group ${call.type === "video" ? "video" : "voice"} call in ${call.group.name}`
          : `${call.type === "video" ? "Video" : "Voice"} call with ${call.peer.name}`
      }
      className="overlay-dark fixed inset-0 z-50 flex flex-col items-center justify-between bg-bg px-6 py-10 text-white focus:outline-none"
    >
      {showVideo && (
        <video
          ref={remoteVideo}
          autoPlay
          playsInline
          data-testid="remote-video"
          className="absolute inset-0 h-full w-full bg-bg-deep object-cover"
        />
      )}
      {/* Voice calls play the other side through an audio element (video calls through the video). */}
      {!showVideo && inCall && !call.group && <audio ref={remoteAudio} autoPlay data-testid="remote-audio" />}

      <div className={cn("relative z-10 flex flex-col items-center gap-3 text-center", showVideo && "self-start items-start text-left")}>
        <p className="text-xs uppercase tracking-wider text-text-2">
          {call.group ? "Group " : ""}
          {call.type === "video" ? "video call" : "voice call"}
        </p>
        {!showVideo && !groupGrid && (
          <Avatar src={call.group ? call.group.avatarUrl : call.peer.avatarUrl} name={call.group?.name ?? call.peer.name} size="xl" />
        )}
        <h2 className="text-2xl font-extrabold">{call.group?.name ?? call.peer.name}</h2>
        <p className="text-sm text-light" aria-live="polite">
          {statusLine(call, elapsed)}
        </p>
        {call.notice && <p className="max-w-xs rounded-chip bg-surface/85 px-3 py-1.5 text-xs text-white/80">{call.notice}</p>}
        {call.error && (
          <p role="alert" className="max-w-xs rounded bg-danger/15 px-3 py-1.5 text-sm text-danger">
            {call.error}
          </p>
        )}
      </div>

      {groupGrid && (
        <div className="relative z-10 flex w-full flex-1 items-center justify-center py-6">
          <GroupCallGrid call={call} />
        </div>
      )}

      {showVideo && hasLocalVideo && (
        <video
          ref={localVideo}
          autoPlay
          playsInline
          muted // never play your own microphone back (echo)
          data-testid="local-video"
          className={cn(
            "absolute right-4 top-4 z-10 h-40 w-28 rounded-[18px] border-2 border-light/35 bg-surface object-cover sm:h-48 sm:w-36",
            call.cameraOff && "opacity-0"
          )}
        />
      )}

      <div className="relative z-10 flex items-end gap-6">
        {call.phase === "incoming" && (
          <>
            <RoundButton label="Decline" tone="danger" onClick={() => void actions.decline()}>
              <PhoneOff className="h-6 w-6" aria-hidden="true" />
            </RoundButton>
            <RoundButton label="Accept" tone="accept" onClick={() => void actions.accept()}>
              {call.type === "video" ? <Video className="h-6 w-6" aria-hidden="true" /> : <Phone className="h-6 w-6" aria-hidden="true" />}
            </RoundButton>
          </>
        )}

        {(call.phase === "outgoing" || inCall) && (
          <>
            <RoundButton label={call.muted ? "Unmute" : "Mute"} tone={call.muted ? "active" : "neutral"} onClick={actions.toggleMute}>
              {call.muted ? <MicOff className="h-6 w-6" aria-hidden="true" /> : <Mic className="h-6 w-6" aria-hidden="true" />}
            </RoundButton>
            {call.type === "video" && hasLocalVideo && (
              <RoundButton
                label={call.cameraOff ? "Camera on" : "Camera off"}
                tone={call.cameraOff ? "active" : "neutral"}
                onClick={actions.toggleCamera}
              >
                {call.cameraOff ? <VideoOff className="h-6 w-6" aria-hidden="true" /> : <Video className="h-6 w-6" aria-hidden="true" />}
              </RoundButton>
            )}
            <RoundButton label={call.group ? "Leave" : "End"} tone="danger" onClick={() => void actions.hangUp()}>
              <PhoneOff className="h-6 w-6" aria-hidden="true" />
            </RoundButton>
          </>
        )}

        {call.phase === "ended" && (
          <RoundButton label="Close" onClick={actions.dismiss}>
            <X className="h-6 w-6" aria-hidden="true" />
          </RoundButton>
        )}
      </div>
    </div>
  );
}
