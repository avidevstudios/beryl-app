"use client";

import { create } from "zustand";
import type { CallPeer, CallType } from "@/types/api";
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
}

export interface CallActions {
  startCall: (peer: CallPeer, type: CallType) => Promise<void>;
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
