// Phase 12b — one RTCPeerConnection for a 1:1 call.
//
// The caller makes the offer once the call is accepted; the callee answers.
// Local ICE candidates are batched (one signal per CANDIDATE_BATCH_MS) and
// remote ones are queued until the remote description is set. If the
// connection drops, the caller tries an ICE restart (a new offer with
// iceRestart); if it still isn't back after GIVE_UP_MS the session reports
// "failed" and the call is ended. Everything browser-specific is injected,
// so tests run it against a fake peer connection.

import type { CallSignal, IceCandidatePayload } from "@/types/api";

export type CallConnectionState = "connecting" | "connected" | "reconnecting" | "failed";

export const CANDIDATE_BATCH_MS = 100;
export const RESTART_AFTER_MS = 3_000;
export const GIVE_UP_MS = 15_000;
export const MAX_ICE_RESTARTS = 2;

export interface CallSessionDeps {
  createPeerConnection: (config: RTCConfiguration) => RTCPeerConnection;
  sendSignal: (signal: CallSignal) => Promise<unknown>;
  onRemoteStream: (stream: MediaStream) => void;
  onStateChange: (state: CallConnectionState) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

function candidateJson(candidate: RTCIceCandidate | RTCIceCandidateInit): IceCandidatePayload {
  const init = "toJSON" in candidate && typeof candidate.toJSON === "function" ? candidate.toJSON() : candidate;
  return {
    candidate: init.candidate ?? "",
    sdpMid: init.sdpMid ?? null,
    sdpMLineIndex: init.sdpMLineIndex ?? null,
    usernameFragment: init.usernameFragment ?? null,
  };
}

export class CallSession {
  private readonly pc: RTCPeerConnection;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private outgoing: IceCandidatePayload[] = [];
  private batchTimer: unknown = null;
  private pendingRemote: IceCandidatePayload[] = [];
  private restartTimer: unknown = null;
  private giveUpTimer: unknown = null;
  private restarts = 0;
  private closed = false;

  constructor(
    private readonly role: "caller" | "callee",
    localStream: MediaStream,
    iceServers: RTCIceServer[],
    private readonly deps: CallSessionDeps
  ) {
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.pc = deps.createPeerConnection({ iceServers });
    for (const track of localStream.getTracks()) this.pc.addTrack(track, localStream);

    this.pc.ontrack = (event) => {
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      this.deps.onRemoteStream(stream);
    };
    this.pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.outgoing.push(candidateJson(event.candidate));
        if (!this.batchTimer) this.batchTimer = this.setTimer(() => void this.flushCandidates(), CANDIDATE_BATCH_MS);
      } else {
        void this.flushCandidates(); // gathering finished
      }
    };
    this.pc.onconnectionstatechange = () => this.handleConnectionState(this.pc.connectionState);
    this.deps.onStateChange("connecting");
  }

  /** The caller makes the first offer; the callee waits for it. */
  async start(): Promise<void> {
    if (this.role === "caller") await this.sendOffer(false);
  }

  async handleSignal(signal: CallSignal): Promise<void> {
    if (this.closed) return;
    if (signal.type === "offer") {
      await this.pc.setRemoteDescription({ type: "offer", sdp: signal.sdp });
      await this.drainRemoteCandidates();
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      await this.deps.sendSignal({ type: "answer", sdp: answer.sdp ?? "" });
    } else if (signal.type === "answer") {
      await this.pc.setRemoteDescription({ type: "answer", sdp: signal.sdp });
      await this.drainRemoteCandidates();
    } else {
      for (const candidate of signal.candidates) {
        if (this.pc.remoteDescription) await this.addCandidate(candidate);
        else this.pendingRemote.push(candidate);
      }
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const timer of [this.batchTimer, this.restartTimer, this.giveUpTimer]) if (timer) this.clearTimer(timer);
    this.pc.ontrack = null;
    this.pc.onicecandidate = null;
    this.pc.onconnectionstatechange = null;
    this.pc.close();
  }

  private async sendOffer(iceRestart: boolean): Promise<void> {
    const offer = await this.pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
    await this.pc.setLocalDescription(offer);
    await this.deps.sendSignal({ type: "offer", sdp: offer.sdp ?? "" });
  }

  private async flushCandidates(): Promise<void> {
    if (this.batchTimer) this.clearTimer(this.batchTimer);
    this.batchTimer = null;
    if (this.closed || this.outgoing.length === 0) return;
    const batch = this.outgoing.splice(0, 50);
    await this.deps.sendSignal({ type: "candidates", candidates: batch }).catch(() => {});
    if (this.outgoing.length > 0) await this.flushCandidates();
  }

  private async drainRemoteCandidates(): Promise<void> {
    const queued = this.pendingRemote.splice(0);
    for (const candidate of queued) await this.addCandidate(candidate);
  }

  private async addCandidate(candidate: IceCandidatePayload): Promise<void> {
    try {
      await this.pc.addIceCandidate(candidate as RTCIceCandidateInit);
    } catch {
      // A candidate from before an ICE restart, or for a transport that's gone — harmless.
    }
  }

  private handleConnectionState(state: RTCPeerConnectionState): void {
    if (this.closed) return;
    if (state === "connected") {
      for (const timer of [this.restartTimer, this.giveUpTimer]) if (timer) this.clearTimer(timer);
      this.restartTimer = this.giveUpTimer = null;
      this.deps.onStateChange("connected");
      return;
    }
    if (state !== "disconnected" && state !== "failed") return;

    this.deps.onStateChange("reconnecting");
    if (this.role === "caller" && !this.restartTimer && this.restarts < MAX_ICE_RESTARTS) {
      // "disconnected" often recovers by itself; "failed" won't — restart right away.
      this.restartTimer = this.setTimer(
        () => {
          this.restartTimer = null;
          if (this.closed || this.pc.connectionState === "connected") return;
          this.restarts++;
          void this.sendOffer(true).catch(() => {});
        },
        state === "failed" ? 0 : RESTART_AFTER_MS
      );
    }
    if (!this.giveUpTimer) {
      this.giveUpTimer = this.setTimer(() => {
        this.giveUpTimer = null;
        if (!this.closed && this.pc.connectionState !== "connected") this.deps.onStateChange("failed");
      }, GIVE_UP_MS);
    }
  }
}
