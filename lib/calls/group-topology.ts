// Phase 12c — how a group call's media flows. The rest of the client only
// talks to GroupMediaTopology, so the full mesh below can later be swapped
// for a media server (SFU) without touching the call controller or screens.

import { CallSession, type CallConnectionState, type CallSessionDeps } from "@/lib/calls/call-session";
import type { CallSignal } from "@/types/api";

export interface GroupMediaTopology {
  /** Someone joined (or was already there when we joined). */
  addPeer(userId: string): void;
  /** Someone left or was dropped. */
  removePeer(userId: string): void;
  /** A signal from a participant (queued if their peer isn't set up yet). */
  handleSignal(from: string, signal: CallSignal): Promise<void>;
  peers(): string[];
  close(): void;
}

export interface MeshTopologyDeps {
  createPeerConnection: CallSessionDeps["createPeerConnection"];
  sendSignal: (to: string, signal: CallSignal) => Promise<unknown>;
  onRemoteStream: (userId: string, stream: MediaStream) => void;
  onPeerState: (userId: string, state: CallConnectionState) => void;
}

/**
 * Who makes the offer between two participants: the one with the smaller
 * user id. Both sides compute the same answer, so two peers never offer to
 * each other at once (no glare).
 */
export function shouldOffer(selfId: string, peerId: string): boolean {
  return selfId < peerId;
}

const MAX_PENDING_SIGNALS_PER_PEER = 200;

/** A full mesh: one CallSession (the 1:1 peer connection) per other participant. Fine up to ~4 people. */
export class MeshTopology implements GroupMediaTopology {
  private readonly sessions = new Map<string, CallSession>();
  private readonly pending = new Map<string, CallSignal[]>();
  private closed = false;

  constructor(
    private readonly selfId: string,
    private readonly localStream: MediaStream,
    private readonly iceServers: RTCIceServer[],
    private readonly deps: MeshTopologyDeps
  ) {}

  addPeer(userId: string): void {
    if (this.closed || userId === this.selfId || this.sessions.has(userId)) return;
    const session = new CallSession(shouldOffer(this.selfId, userId) ? "caller" : "callee", this.localStream, this.iceServers, {
      createPeerConnection: this.deps.createPeerConnection,
      sendSignal: (signal) => this.deps.sendSignal(userId, signal),
      onRemoteStream: (stream) => this.deps.onRemoteStream(userId, stream),
      onStateChange: (state) => this.deps.onPeerState(userId, state),
    });
    this.sessions.set(userId, session);
    const queued = this.pending.get(userId) ?? [];
    this.pending.delete(userId);
    void (async () => {
      for (const signal of queued) await session.handleSignal(signal).catch(() => {});
      await session.start().catch(() => this.deps.onPeerState(userId, "failed"));
    })();
  }

  removePeer(userId: string): void {
    this.sessions.get(userId)?.close();
    this.sessions.delete(userId);
    this.pending.delete(userId);
  }

  async handleSignal(from: string, signal: CallSignal): Promise<void> {
    if (this.closed) return;
    const session = this.sessions.get(from);
    if (session) {
      await session.handleSignal(signal).catch(() => {});
      return;
    }
    // Their signal can arrive before the group-call:state that tells us they joined.
    const queue = this.pending.get(from) ?? [];
    if (queue.length < MAX_PENDING_SIGNALS_PER_PEER) queue.push(signal);
    this.pending.set(from, queue);
  }

  peers(): string[] {
    return [...this.sessions.keys()];
  }

  close(): void {
    this.closed = true;
    for (const session of this.sessions.values()) session.close();
    this.sessions.clear();
    this.pending.clear();
  }
}
