// Phase 12b — the client side of a call, independent of React: it reacts to
// call events from user:{id}, talks to /api/calls, owns the mic/camera and
// the CallSession, and writes what the screen should show into the call
// store. CallManager (mounted once in the app layout) creates one per tab.

import { ApiError } from "@/lib/api-client";
import { CallSession, type CallConnectionState } from "@/lib/calls/call-session";
import { CallMediaError, stopStream } from "@/lib/calls/media";
import { MeshTopology, type GroupMediaTopology } from "@/lib/calls/group-topology";
import { useCallStore, type CallUiState, type GroupCallParticipantUi, type GroupRef } from "@/store/call-store";
import type { CallEventName } from "@/lib/calls/call-events";
import type {
  CallPeer,
  CallSignal,
  CallStatus,
  CallType,
  CallView,
  GroupCallParticipant,
  GroupCallSummary,
  IceServersResponse,
} from "@/types/api";

export const RING_TIMEOUT_MS = 40_000;
/** The ringing side asks the server a little after the timeout — that settles it as missed. */
const RING_CHECK_GRACE_MS = 2_000;
export const HEARTBEAT_MS = 15_000;
/** How long the "Call ended" screen stays before it closes. */
export const ENDED_SCREEN_MS = 2_500;

interface ApiLike {
  get: <T>(path: string) => Promise<T>;
  post: <T>(path: string, body?: unknown) => Promise<T>;
}

export interface CallControllerDeps {
  api: ApiLike;
  deviceId: string;
  createPeerConnection: (config: RTCConfiguration) => RTCPeerConnection;
  getMedia: (type: CallType) => Promise<{ stream: MediaStream; notice: string | null }>;
  /** Browser notification for an incoming call (the caller decides if it's allowed). */
  notifyIncoming?: (call: CallView) => void;
  /** A call finished — e.g. refresh the history. */
  onFinished?: () => void;
  sendBeacon?: (url: string) => void;
  now?: () => number;
  /** Phase 12c — the signed-in user's id (to tell "joined from another tab" apart). */
  selfId?: () => string | null;
  /** Phase 12c — a group's call changed (refresh its banner and the chats list). */
  onGroupCallState?: (groupId: string) => void;
}

const END_LABELS: Record<CallStatus, { outgoing: string; incoming: string }> = {
  ringing: { outgoing: "Call ended", incoming: "Call ended" },
  accepted: { outgoing: "Call ended", incoming: "Call ended" },
  ended: { outgoing: "Call ended", incoming: "Call ended" },
  declined: { outgoing: "Call declined", incoming: "Call declined" },
  cancelled: { outgoing: "Call cancelled", incoming: "Missed call" },
  missed: { outgoing: "No answer", incoming: "Missed call" },
  busy: { outgoing: "Busy — they're on another call", incoming: "Missed call" },
};

function messageOf(err: unknown, fallback: string): string {
  if (err instanceof CallMediaError) return err.message;
  if (err instanceof ApiError) return err.message;
  return fallback;
}

export class CallController {
  private session: CallSession | null = null;
  private pendingSignals: CallSignal[] = [];
  private ringTimer: ReturnType<typeof setTimeout> | null = null;
  private endedTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  /** Bumped on every new call, so late async work from an old call is ignored. */
  private generation = 0;
  // Phase 12c — group calls.
  private topology: GroupMediaTopology | null = null;
  private pendingGroupSignals: { from: string; signal: CallSignal }[] = [];
  private groupSelfId: string | null = null;
  private latestParticipants: GroupCallParticipant[] = [];

  constructor(private readonly deps: CallControllerDeps) {}

  private get state(): CallUiState | null {
    return useCallStore.getState().call;
  }

  private set(call: CallUiState | null): void {
    useCallStore.getState().setCall(call);
  }

  private patch(patch: Partial<CallUiState>): void {
    useCallStore.getState().patchCall(patch);
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private isBusy(): boolean {
    const s = this.state;
    return Boolean(s && s.phase !== "ended");
  }

  // -------------------------------------------------------------------------
  // User actions
  // -------------------------------------------------------------------------

  async startCall(peer: CallPeer, type: CallType): Promise<void> {
    if (this.isBusy()) return;
    const gen = this.reset();
    this.set(this.fresh({ callId: null, phase: "outgoing", type, direction: "outgoing", peer }));

    let media: { stream: MediaStream; notice: string | null };
    try {
      media = await this.deps.getMedia(type);
    } catch (err) {
      if (gen === this.generation) this.finishWith(null, messageOf(err, "Couldn't start your microphone."));
      return;
    }
    if (gen !== this.generation) return stopStream(media.stream); // hung up while asking for permission
    this.patch({ localStream: media.stream, notice: media.notice, cameraOff: type === "video" && media.stream.getVideoTracks().length === 0 });

    try {
      const { call } = await this.deps.api.post<{ call: CallView }>("/api/calls", {
        calleeId: peer.userId,
        type,
        deviceId: this.deps.deviceId,
      });
      if (gen !== this.generation) {
        void this.deps.api.post(`/api/calls/${call.callId}/end`).catch(() => {});
        return;
      }
      this.patch({ callId: call.callId });
      this.armRingCheck(call.callId);
    } catch (err) {
      if (gen !== this.generation) return;
      this.cleanupMedia();
      this.finishWith(null, messageOf(err, "Couldn't start the call."));
    }
  }

  async accept(): Promise<void> {
    const s = this.state;
    if (!s || s.phase !== "incoming" || !s.callId) return;
    const { callId, type } = s;
    const gen = this.generation;
    this.clearRingTimer();
    this.patch({ phase: "connecting", connection: "new" });

    if (s.group) {
      // Phase 12c: answering a group call = joining it.
      if (!(await this.acquireMedia(type, gen))) {
        void this.deps.api.post(`/api/calls/${callId}/decline`).catch(() => {});
        return;
      }
      await this.joinExisting(callId, gen);
      return;
    }

    let media: { stream: MediaStream; notice: string | null };
    try {
      media = await this.deps.getMedia(type);
    } catch (err) {
      // Without a mic we can't answer: decline, and say why.
      void this.deps.api.post(`/api/calls/${callId}/decline`).catch(() => {});
      if (gen === this.generation) this.finishWith(null, messageOf(err, "Couldn't start your microphone."));
      return;
    }
    if (gen !== this.generation) return stopStream(media.stream);
    this.patch({ localStream: media.stream, notice: media.notice, cameraOff: type === "video" && media.stream.getVideoTracks().length === 0 });

    try {
      await this.deps.api.post(`/api/calls/${callId}/accept`, { deviceId: this.deps.deviceId });
    } catch (err) {
      if (gen !== this.generation) return;
      this.cleanupMedia();
      this.finishWith(null, messageOf(err, "Couldn't answer the call."));
      return;
    }
    if (gen !== this.generation) return;
    await this.beginSession("callee", callId, gen);
  }

  async decline(): Promise<void> {
    const s = this.state;
    if (!s || s.phase !== "incoming" || !s.callId) return;
    const callId = s.callId;
    this.reset();
    this.set(null);
    await this.deps.api.post(`/api/calls/${callId}/decline`).catch(() => {});
    this.deps.onFinished?.();
  }

  async hangUp(): Promise<void> {
    const s = this.state;
    if (!s || s.phase === "ended") return;
    const callId = s.callId;
    this.cleanupMedia();
    this.finishWith("Call ended", null);
    if (callId) await this.deps.api.post(`/api/calls/${callId}/end`).catch(() => {});
    this.deps.onFinished?.();
  }

  toggleMute(): void {
    const s = this.state;
    if (!s?.localStream) return;
    const muted = !s.muted;
    s.localStream.getAudioTracks().forEach((t) => (t.enabled = !muted));
    this.patch({ muted });
    this.sendGroupMediaState();
  }

  toggleCamera(): void {
    const s = this.state;
    if (!s?.localStream || s.localStream.getVideoTracks().length === 0) return;
    const cameraOff = !s.cameraOff;
    s.localStream.getVideoTracks().forEach((t) => (t.enabled = !cameraOff));
    this.patch({ cameraOff });
    this.sendGroupMediaState();
  }

  // -------------------------------------------------------------------------
  // Phase 12c — group calls (full mesh behind GroupMediaTopology)
  // -------------------------------------------------------------------------

  /** Starts a call in the group — or, if one is already going, joins it. */
  async startGroupCall(group: GroupRef, type: CallType): Promise<void> {
    if (this.isBusy()) return;
    const gen = this.reset();
    const asPeer: CallPeer = { userId: group.groupId, name: group.name, username: "", avatarUrl: group.avatarUrl };
    this.set(this.fresh({ callId: null, phase: "connecting", type, direction: "outgoing", peer: asPeer }, group));
    if (!(await this.acquireMedia(type, gen))) return;

    try {
      const res = await this.deps.api.post<{ call: GroupCallSummary; viewerId: string }>(`/api/groups/${group.groupId}/call`, {
        type,
        deviceId: this.deps.deviceId,
      });
      if (gen !== this.generation) {
        void this.deps.api.post(`/api/calls/${res.call.callId}/end`).catch(() => {});
        return;
      }
      await this.enterGroupCall(res.call, res.viewerId, gen);
    } catch (err) {
      if (gen !== this.generation) return;
      if (err instanceof ApiError && err.code === "call_in_progress") {
        const ongoing = await this.deps.api
          .get<{ call: GroupCallSummary | null }>(`/api/groups/${group.groupId}/call`)
          .then((r) => r.call)
          .catch(() => null);
        if (ongoing && gen === this.generation) {
          this.patch({ type: ongoing.type });
          await this.joinExisting(ongoing.callId, gen);
          return;
        }
      }
      this.cleanupMedia();
      this.finishWith(null, messageOf(err, "Couldn't start the call."));
    }
  }

  /** Joins a group's ongoing call (the banner's Join). */
  async joinGroupCall(call: GroupCallSummary): Promise<void> {
    if (this.isBusy()) return;
    const gen = this.reset();
    const group = { groupId: call.groupId, name: call.groupName, avatarUrl: call.groupAvatarUrl };
    this.set(this.fresh({ callId: null, phase: "connecting", type: call.type, direction: "incoming", peer: call.startedBy }, group));
    if (!(await this.acquireMedia(call.type, gen))) return;
    await this.joinExisting(call.callId, gen);
  }

  private async acquireMedia(type: CallType, gen: number): Promise<boolean> {
    try {
      const media = await this.deps.getMedia(type);
      if (gen !== this.generation) {
        stopStream(media.stream);
        return false;
      }
      this.patch({
        localStream: media.stream,
        notice: media.notice,
        cameraOff: type === "video" && media.stream.getVideoTracks().length === 0,
      });
      return true;
    } catch (err) {
      if (gen === this.generation) this.finishWith(null, messageOf(err, "Couldn't start your microphone."));
      return false;
    }
  }

  private async joinExisting(callId: string, gen: number): Promise<void> {
    try {
      const res = await this.deps.api.post<{ call: GroupCallSummary; viewerId: string }>(`/api/calls/${callId}/join`, {
        deviceId: this.deps.deviceId,
      });
      if (gen !== this.generation) {
        void this.deps.api.post(`/api/calls/${callId}/end`).catch(() => {});
        return;
      }
      await this.enterGroupCall(res.call, res.viewerId, gen);
    } catch (err) {
      if (gen !== this.generation) return;
      this.cleanupMedia();
      this.finishWith(null, messageOf(err, "Couldn't join the call."));
    }
  }

  private async enterGroupCall(call: GroupCallSummary, viewerId: string, gen: number): Promise<void> {
    this.groupSelfId = viewerId;
    this.latestParticipants = call.participants;
    this.patch({
      callId: call.callId,
      phase: "active",
      connection: "connected",
      connectedAt: this.now(),
      type: call.type,
      group: { groupId: call.groupId, name: call.groupName, avatarUrl: call.groupAvatarUrl },
    });
    this.applyParticipants(call.participants);
    this.startHeartbeat(call.callId);

    let iceServers: RTCIceServer[] = [];
    try {
      iceServers = (await this.deps.api.get<IceServersResponse>(`/api/calls/${call.callId}/ice-servers`)).iceServers;
    } catch {
      // Host candidates only — enough on one machine/network.
    }
    const s = this.state;
    if (gen !== this.generation || !s?.localStream || s.callId !== call.callId) return;

    const callId = call.callId;
    this.topology = new MeshTopology(viewerId, s.localStream, iceServers, {
      createPeerConnection: this.deps.createPeerConnection,
      sendSignal: (to, signal) => this.deps.api.post(`/api/calls/${callId}/signal`, { ...signal, to }),
      onRemoteStream: (userId, stream) => this.updateParticipant(userId, { stream }),
      onPeerState: (userId, state) => {
        this.updateParticipant(userId, { connection: state });
        // That peer gave up; they're re-added (fresh connection) on the next group-call:state.
        if (state === "failed") this.topology?.removePeer(userId);
      },
    });
    const queued = this.pendingGroupSignals.splice(0);
    this.applyParticipants(this.latestParticipants);
    for (const { from, signal } of queued) await this.topology.handleSignal(from, signal);
  }

  /** The server's list of who's in the call → tiles, plus adding/dropping peer connections. */
  private applyParticipants(list: GroupCallParticipant[]): void {
    const self = this.groupSelfId;
    const s = this.state;
    if (!self || !s) return;
    if (!list.some((p) => p.userId === self)) {
      // Dropped: we left the group, were removed, or went silent too long.
      this.cleanupMedia();
      this.finishWith("Call ended", null);
      this.deps.onFinished?.();
      return;
    }
    const existing = new Map(s.participants.map((p) => [p.userId, p]));
    const others = list.filter((p) => p.userId !== self);
    const next: GroupCallParticipantUi[] = others.map((p) => ({
      userId: p.userId,
      name: p.name,
      avatarUrl: p.avatarUrl,
      muted: p.muted,
      cameraOff: p.cameraOff,
      stream: existing.get(p.userId)?.stream ?? null,
      connection: existing.get(p.userId)?.connection ?? "new",
    }));
    this.patch({ participants: next });
    if (this.topology) {
      const ids = new Set(others.map((p) => p.userId));
      for (const id of this.topology.peers()) if (!ids.has(id)) this.topology.removePeer(id);
      for (const p of others) this.topology.addPeer(p.userId);
    }
  }

  private updateParticipant(userId: string, patch: Partial<GroupCallParticipantUi>): void {
    const s = this.state;
    if (!s) return;
    this.patch({ participants: s.participants.map((p) => (p.userId === userId ? { ...p, ...patch } : p)) });
  }

  private onGroupState({ groupId, call }: { groupId: string; call: GroupCallSummary | null }): void {
    this.deps.onGroupCallState?.(groupId);
    const s = this.state;
    if (!s?.group || s.group.groupId !== groupId || s.phase === "ended") return;

    if (s.phase === "incoming") {
      // Stop ringing if the call is over, or we joined it from another tab.
      const self = this.deps.selfId?.() ?? null;
      if (!call || call.callId !== s.callId || (self && call.participants.some((p) => p.userId === self))) {
        this.reset();
        this.set(null);
      }
      return;
    }
    if (!s.callId || !this.groupSelfId) return; // still starting/joining — the join response has the list
    if (!call || call.callId !== s.callId) {
      this.cleanupMedia();
      this.finishWith("Call ended", null);
      this.deps.onFinished?.();
      return;
    }
    this.latestParticipants = call.participants;
    this.applyParticipants(call.participants);
  }

  /** Your mute/camera state, for the others' tiles. */
  private sendGroupMediaState(): void {
    const s = this.state;
    if (!s?.group || !s.callId || s.phase !== "active") return;
    void this.deps.api.post(`/api/calls/${s.callId}/heartbeat`, { muted: s.muted, cameraOff: s.cameraOff }).catch(() => {});
  }

  dismiss(): void {
    if (this.state?.phase !== "ended") return;
    this.clearEndedTimer();
    this.set(null);
  }

  // -------------------------------------------------------------------------
  // Server events (user:{id})
  // -------------------------------------------------------------------------

  handleEvent(event: CallEventName, payload: unknown): void {
    switch (event) {
      case "call:incoming":
        this.onIncoming((payload as { call: CallView }).call, true);
        break;
      case "call:accepted":
        void this.onAccepted(payload as { callId: string; calleeDeviceId: string });
        break;
      case "call:ended":
        this.onEnded(payload as { callId: string; status: CallStatus });
        break;
      case "call:signal":
        void this.onSignal(payload as { callId: string; toDevice: string | null; signal: CallSignal; from?: string });
        break;
      case "group-call:state":
        this.onGroupState(payload as { groupId: string; call: GroupCallSummary | null });
        break;
    }
  }

  /** A tab opened while a call is ringing for us should ring too. */
  async restore(): Promise<void> {
    try {
      const { call } = await this.deps.api.get<{ call: CallView | null }>("/api/calls/active");
      if (call && call.status === "ringing" && call.direction === "incoming") this.onIncoming(call, false);
    } catch {
      // Not critical — the next call:incoming will ring.
    }
  }

  /** Page unload: hang up for real (the beacon survives the unload) and release the devices. */
  handlePageHide(): void {
    const s = this.state;
    if (!s || s.phase === "ended" || s.phase === "incoming") return; // a ringing tab closing shouldn't decline for the other tabs
    if (s.callId) this.deps.sendBeacon?.(`/api/calls/${s.callId}/end`);
    this.cleanupMedia();
    this.set(null);
  }

  dispose(): void {
    this.cleanupMedia();
    this.clearEndedTimer();
  }

  private onIncoming(call: CallView, notify: boolean): void {
    if (this.isBusy()) return; // the server already refuses a second call; this tab is mid-call
    if (call.group) {
      // Phase 12c: a group call rings for RING_TIMEOUT_MS, then just stops (the call goes on; the banner offers Join).
      this.reset();
      this.set(this.fresh({ callId: call.callId, phase: "incoming", type: call.type, direction: "incoming", peer: call.peer }, call.group));
      this.ringTimer = setTimeout(() => {
        this.ringTimer = null;
        const s = this.state;
        if (s?.phase === "incoming" && s.callId === call.callId) this.set(null);
      }, RING_TIMEOUT_MS);
      if (notify) this.deps.notifyIncoming?.(call);
      return;
    }
    this.reset();
    this.set(this.fresh({ callId: call.callId, phase: "incoming", type: call.type, direction: "incoming", peer: call.peer }));
    const expiresAt = call.ringingExpiresAt ? Date.parse(call.ringingExpiresAt) : this.now() + RING_TIMEOUT_MS;
    this.armRingCheck(call.callId, Math.max(0, expiresAt - this.now()));
    if (notify) this.deps.notifyIncoming?.(call);
  }

  private async onAccepted({ callId, calleeDeviceId }: { callId: string; calleeDeviceId: string }): Promise<void> {
    const s = this.state;
    if (!s || s.callId !== callId) return;
    if (s.direction === "incoming") {
      // Answered in another tab: this one stops ringing.
      if (calleeDeviceId !== this.deps.deviceId && s.phase === "incoming") {
        this.reset();
        this.set(null);
      }
      return;
    }
    if (s.phase !== "outgoing") return;
    this.clearRingTimer();
    this.patch({ phase: "connecting", connection: "new" });
    await this.beginSession("caller", callId, this.generation);
  }

  private onEnded({ callId, status }: { callId: string; status: CallStatus }): void {
    const s = this.state;
    if (!s || s.callId !== callId || s.phase === "ended") return;
    this.cleanupMedia();
    if (s.phase === "incoming" && status !== "missed" && status !== "cancelled") {
      // Declined from another tab — just stop ringing.
      this.set(null);
    } else {
      this.finishWith(END_LABELS[status]?.[s.direction] ?? "Call ended", null);
    }
    this.deps.onFinished?.();
  }

  private async onSignal({
    callId,
    toDevice,
    signal,
    from,
  }: {
    callId: string;
    toDevice: string | null;
    signal: CallSignal;
    from?: string;
  }): Promise<void> {
    const s = this.state;
    if (!s || s.callId !== callId || (toDevice && toDevice !== this.deps.deviceId)) return;
    if (s.group) {
      if (!from) return;
      if (this.topology) await this.topology.handleSignal(from, signal);
      else this.pendingGroupSignals.push({ from, signal }); // before ICE servers arrived
      return;
    }
    if (!this.session) {
      this.pendingSignals.push(signal); // arrived before ICE servers were fetched
      return;
    }
    await this.session.handleSignal(signal).catch(() => {});
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private async beginSession(role: "caller" | "callee", callId: string, gen: number): Promise<void> {
    this.startHeartbeat(callId);
    let iceServers: RTCIceServer[] = [];
    try {
      iceServers = (await this.deps.api.get<IceServersResponse>(`/api/calls/${callId}/ice-servers`)).iceServers;
    } catch {
      // Fall back to host candidates only — enough on one machine/network.
    }
    const s = this.state;
    if (gen !== this.generation || !s?.localStream || s.callId !== callId) return;

    this.session = new CallSession(role, s.localStream, iceServers, {
      createPeerConnection: this.deps.createPeerConnection,
      sendSignal: (signal) => this.deps.api.post(`/api/calls/${callId}/signal`, signal),
      onRemoteStream: (stream) => this.patch({ remoteStream: stream }),
      onStateChange: (state) => this.onConnectionState(state, gen),
    });
    const queued = this.pendingSignals.splice(0);
    for (const signal of queued) await this.session.handleSignal(signal).catch(() => {});
    await this.session.start().catch(() => this.onConnectionState("failed", gen));
  }

  private onConnectionState(state: CallConnectionState, gen: number): void {
    if (gen !== this.generation) return;
    if (state === "connected") {
      this.patch({ phase: "active", connection: "connected", connectedAt: this.state?.connectedAt ?? this.now() });
    } else if (state === "failed") {
      const callId = this.state?.callId;
      this.cleanupMedia();
      this.finishWith("Call ended", "The connection was lost.");
      if (callId) void this.deps.api.post(`/api/calls/${callId}/end`).catch(() => {});
      this.deps.onFinished?.();
    } else {
      this.patch({ connection: state });
    }
  }

  private armRingCheck(callId: string, ms: number = RING_TIMEOUT_MS): void {
    this.clearRingTimer();
    this.ringTimer = setTimeout(() => {
      this.ringTimer = null;
      // Reading the call makes the server settle it (ringing → missed) and broadcast call:ended.
      void this.deps.api
        .get<{ call: CallView }>(`/api/calls/${callId}`)
        .then(({ call }) => {
          if (call.status !== "ringing" && call.status !== "accepted") this.onEnded({ callId, status: call.status });
        })
        .catch(() => {});
    }, ms + RING_CHECK_GRACE_MS);
  }

  private startHeartbeat(callId: string): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = setInterval(() => {
      // Group calls (Phase 12c) also carry your mute/camera state.
      const s = this.state;
      const body = s?.group ? { muted: s.muted, cameraOff: s.cameraOff } : undefined;
      void this.deps.api.post(`/api/calls/${callId}/heartbeat`, body).catch(() => {});
    }, HEARTBEAT_MS);
  }

  /** Starts a new call generation: drops the old session, timers and devices. */
  private reset(): number {
    this.cleanupMedia();
    this.clearEndedTimer();
    this.pendingSignals = [];
    return ++this.generation;
  }

  /** Closes the connection and ALWAYS releases the mic/camera. */
  private cleanupMedia(): void {
    this.clearRingTimer();
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.session?.close();
    this.session = null;
    this.topology?.close();
    this.topology = null;
    this.pendingGroupSignals = [];
    const s = this.state;
    if (s) {
      stopStream(s.localStream);
      this.patch({
        localStream: null,
        remoteStream: null,
        participants: s.participants.map((p) => ({ ...p, stream: null })),
      });
    }
  }

  private finishWith(label: string | null, error: string | null): void {
    const s = this.state;
    if (!s) return;
    this.generation++;
    this.set({ ...s, phase: "ended", endLabel: label ?? (error ? "Call failed" : "Call ended"), error, localStream: null, remoteStream: null });
    this.clearEndedTimer();
    const gen = this.generation;
    this.endedTimer = setTimeout(() => {
      if (gen === this.generation && this.state?.phase === "ended") this.set(null);
    }, ENDED_SCREEN_MS);
  }

  private fresh(
    init: Pick<CallUiState, "callId" | "phase" | "type" | "direction" | "peer">,
    group: CallUiState["group"] = null
  ): CallUiState {
    if (!group) this.groupSelfId = null;
    return {
      ...init,
      group,
      participants: [],
      connection: "new",
      connectedAt: null,
      muted: false,
      cameraOff: false,
      notice: null,
      error: null,
      endLabel: null,
      localStream: null,
      remoteStream: null,
    };
  }

  private clearRingTimer(): void {
    if (this.ringTimer) clearTimeout(this.ringTimer);
    this.ringTimer = null;
  }

  private clearEndedTimer(): void {
    if (this.endedTimer) clearTimeout(this.endedTimer);
    this.endedTimer = null;
  }
}
