"use client";

import { useEffect, useRef } from "react";
import { MicOff, VideoOff } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import type { CallUiState, GroupCallParticipantUi } from "@/store/call-store";

function useMediaElement<T extends HTMLMediaElement>(stream: MediaStream | null) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream;
  }, [stream]);
  return ref;
}

function connectionLabel(connection: GroupCallParticipantUi["connection"]): string | null {
  switch (connection) {
    case "new":
    case "connecting":
      return "Connecting…";
    case "reconnecting":
      return "Reconnecting…";
    case "failed":
      return "Connection lost";
    default:
      return null;
  }
}

interface TileProps {
  name: string;
  avatarUrl: string | null;
  stream: MediaStream | null;
  muted: boolean;
  cameraOff: boolean;
  isSelf: boolean;
  isVideoCall: boolean;
  status: string | null;
}

function Tile({ name, avatarUrl, stream, muted, cameraOff, isSelf, isVideoCall, status }: TileProps) {
  const videoRef = useMediaElement<HTMLVideoElement>(stream);
  const audioRef = useMediaElement<HTMLAudioElement>(isSelf ? null : stream);
  const showVideo = isVideoCall && !cameraOff && Boolean(stream?.getVideoTracks().length);

  return (
    <div
      role="group"
      data-testid={isSelf ? "tile-self" : "tile-peer"}
      aria-label={`${name}${muted ? ", muted" : ""}`}
      className="relative flex aspect-video items-center justify-center overflow-hidden rounded-[18px] border border-border bg-surface"
    >
      {showVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isSelf} // never play your own microphone back (echo); remote audio plays here
          className={cn("h-full w-full object-cover", isSelf && "-scale-x-100")}
        />
      ) : (
        <>
          <Avatar src={avatarUrl} name={name} size="xl" />
          {/* No video shown: remote audio still needs an element to play through. */}
          {!isSelf && <audio ref={audioRef} autoPlay />}
        </>
      )}
      <div className="absolute bottom-2 left-2 flex items-center gap-1.5 rounded bg-bg-deep/50 px-2 py-0.5 text-xs text-white">
        {muted && <MicOff className="h-3.5 w-3.5" aria-label="Muted" />}
        {isVideoCall && cameraOff && <VideoOff className="h-3.5 w-3.5" aria-label="Camera off" />}
        <span>{isSelf ? "You" : name}</span>
      </div>
      {status && <p className="absolute right-2 top-2 rounded bg-bg-deep/50 px-2 py-0.5 text-xs text-white/80">{status}</p>}
    </div>
  );
}

/**
 * Phase 12c — the group call grid: your own preview plus up to three
 * others (the participant cap is 4), with names and mute indicators.
 */
export function GroupCallGrid({ call }: { call: CallUiState }) {
  const isVideoCall = call.type === "video";
  return (
    <div className={cn("grid w-full max-w-3xl gap-3", call.participants.length === 0 ? "grid-cols-1" : "grid-cols-2")}>
      <Tile
        name="You"
        avatarUrl={null}
        stream={call.localStream}
        muted={call.muted}
        cameraOff={call.cameraOff}
        isSelf
        isVideoCall={isVideoCall}
        status={null}
      />
      {call.participants.map((p) => (
        <Tile
          key={p.userId}
          name={p.name}
          avatarUrl={p.avatarUrl}
          stream={p.stream}
          muted={p.muted}
          cameraOff={p.cameraOff}
          isSelf={false}
          isVideoCall={isVideoCall}
          status={connectionLabel(p.connection)}
        />
      ))}
    </div>
  );
}
