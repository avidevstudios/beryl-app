"use client";

import { create } from "zustand";
import type { CallPeer, CallType, GroupCallSummary } from "@/types/api";
import type { CallConnectionState } from "@/lib/calls/call-session";

/** Phase 12b — what the call screen shows. One call at a time per tab. */
export type CallPhase = "outgoing" | "incoming" | "connecting" | "active" | "ended";

export interface CallUiState {
  callId: string | null;
  phase: CallPhase;
  type: CallType;
  direction: "outgoing" | "incoming";
  peer: CallPeer;
  connection: CallConnectionState | "new";
  /** ms epoch when media first connected — drives the call timer. */
  connectedAt: number | null;
  muted: boolean;
  cameraOff: boolean;
  /** Non-fatal, e.g. "continuing with audio only". */
  notice: string | null;
  /** Why the call couldn't start / ended badly. */
  error: string | null;
  /** "Call ended", "No answer", … while phase is "ended". */
  endLabel: string | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  /** Phase 12c — set for a group call (peer is then who started it). */
  group: { groupId: string; name: string; avatarUrl: string | null } | null;
  /** Phase 12c — the other people in the group call, with their media. */
  participants: GroupCallParticipantUi[];
}

export interface GroupCallParticipantUi {
  userId: string;
  name: string;
  avatarUrl: string | null;
  muted: boolean;
  cameraOff: boolean;
  stream: MediaStream | null;
  connection: CallConnectionState | "new";
}

export type GroupRef = { groupId: string; name: string; avatarUrl: string | null };

export interface CallActions {
  startCall: (peer: CallPeer, type: CallType) => Promise<void>;
  /** Phase 12c — starts a group call, or joins the one already going. */
  startGroupCall: (group: GroupRef, type: CallType) => Promise<void>;
  /** Phase 12c — joins a group's ongoing call (from the banner). */
  joinGroupCall: (call: GroupCallSummary) => Promise<void>;
  accept: () => Promise<void>;
  decline: () => Promise<void>;
  hangUp: () => Promise<void>;
  toggleMute: () => void;
  toggleCamera: () => void;
  dismiss: () => void;
}

interface CallStore {
  call: CallUiState | null;
  /** Registered by CallManager (mounted once in the app layout); null until then. */
  actions: CallActions | null;
  setCall: (call: CallUiState | null) => void;
  patchCall: (patch: Partial<CallUiState>) => void;
  setActions: (actions: CallActions | null) => void;
}

export const useCallStore = create<CallStore>((set) => ({
  call: null,
  actions: null,
  setCall: (call) => set({ call }),
  patchCall: (patch) => set((s) => (s.call ? { call: { ...s.call, ...patch } } : s)),
  setActions: (actions) => set({ actions }),
}));
