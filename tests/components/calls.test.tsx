import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { CallManager } from "@/components/calls/call-manager";
import { CallHistory, describeCallOutcome } from "@/components/calls/call-history";
import { formatCallDuration } from "@/components/calls/call-screen";
import { CallSession, CANDIDATE_BATCH_MS, GIVE_UP_MS } from "@/lib/calls/call-session";
import { getCallMedia, CallMediaError } from "@/lib/calls/media";
import { emitCallEvent } from "@/lib/calls/call-events";
import { ApiError } from "@/lib/api-client";
import { describeNotification } from "@/lib/notifications";
import { useCallStore } from "@/store/call-store";
import type { CallSignal, CallView } from "@/types/api";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

// ---------------------------------------------------------------------------
// Fakes: media tracks/streams and a peer connection
// ---------------------------------------------------------------------------

class FakeTrack {
  enabled = true;
  stop = vi.fn();
  constructor(public kind: "audio" | "video") {}
}

class FakeStream {
  tracks: FakeTrack[];
  constructor(kinds: ("audio" | "video")[]) {
    this.tracks = kinds.map((k) => new FakeTrack(k));
  }
  getTracks() {
    return this.tracks;
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === "audio");
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === "video");
  }
}

class FakePeerConnection {
  static instances: FakePeerConnection[] = [];
  config: RTCConfiguration;
  tracks: unknown[] = [];
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  added: unknown[] = [];
  offers: (RTCOfferOptions | undefined)[] = [];
  connectionState: RTCPeerConnectionState = "new";
  closed = false;
  ontrack: ((e: { streams: unknown[]; track: unknown }) => void) | null = null;
  onicecandidate: ((e: { candidate: unknown }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;

  constructor(config: RTCConfiguration) {
    this.config = config;
    FakePeerConnection.instances.push(this);
  }
  addTrack(track: unknown) {
    this.tracks.push(track);
  }
  async createOffer(options?: RTCOfferOptions) {
    this.offers.push(options);
    return { type: "offer" as const, sdp: `offer-${this.offers.length}` };
  }
  async createAnswer() {
    return { type: "answer" as const, sdp: "answer-1" };
  }
  async setLocalDescription(d: RTCSessionDescriptionInit) {
    this.localDescription = d;
  }
  async setRemoteDescription(d: RTCSessionDescriptionInit) {
    this.remoteDescription = d;
  }
  async addIceCandidate(c: unknown) {
    this.added.push(c);
  }
  close() {
    this.closed = true;
  }
  // test helpers
  emitCandidate(candidate: string | null) {
    this.onicecandidate?.({ candidate: candidate === null ? null : { candidate, sdpMid: "0", sdpMLineIndex: 0 } });
  }
  setState(state: RTCPeerConnectionState) {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
}

const asPc = (config: RTCConfiguration) => new FakePeerConnection(config) as unknown as RTCPeerConnection;
const lastPc = () => FakePeerConnection.instances[FakePeerConnection.instances.length - 1]!;

beforeEach(() => {
  FakePeerConnection.instances = [];
  useCallStore.setState({ call: null, actions: null });
});
afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// CallSession
// ---------------------------------------------------------------------------

describe("CallSession (fake peer connection)", () => {
  const make = (role: "caller" | "callee") => {
    const sent: CallSignal[] = [];
    const states: string[] = [];
    const session = new CallSession(role, new FakeStream(["audio"]) as unknown as MediaStream, [{ urls: ["stun:x"] }], {
      createPeerConnection: asPc,
      sendSignal: async (s) => {
        sent.push(s);
      },
      onRemoteStream: () => {},
      onStateChange: (s) => states.push(s),
    });
    return { session, sent, states, pc: lastPc() };
  };

  it("the caller offers; local candidates go out batched", async () => {
    vi.useFakeTimers();
    const { session, sent, pc } = make("caller");
    expect(pc.config.iceServers).toEqual([{ urls: ["stun:x"] }]);
    expect(pc.tracks).toHaveLength(1);
    await session.start();
    expect(sent).toEqual([{ type: "offer", sdp: "offer-1" }]);

    pc.emitCandidate("c1");
    pc.emitCandidate("c2");
    pc.emitCandidate("c3");
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(CANDIDATE_BATCH_MS);
    expect(sent[1]).toEqual({
      type: "candidates",
      candidates: ["c1", "c2", "c3"].map((candidate) => ({ candidate, sdpMid: "0", sdpMLineIndex: 0, usernameFragment: null })),
    });
  });

  it("the callee queues early candidates, answers the offer, then applies them", async () => {
    const { session, sent, pc } = make("callee");
    await session.start();
    expect(sent).toEqual([]);
    await session.handleSignal({ type: "candidates", candidates: [{ candidate: "early" }] });
    expect(pc.added).toEqual([]);
    await session.handleSignal({ type: "offer", sdp: "remote-offer" });
    expect(pc.remoteDescription).toEqual({ type: "offer", sdp: "remote-offer" });
    expect(pc.added).toEqual([{ candidate: "early" }]);
    expect(sent).toEqual([{ type: "answer", sdp: "answer-1" }]);
  });

  it("a failed connection triggers an ICE restart (caller), then gives up", async () => {
    vi.useFakeTimers();
    const { session, sent, states, pc } = make("caller");
    await session.start();
    pc.setState("connected");
    pc.setState("failed");
    await vi.advanceTimersByTimeAsync(0);
    expect(pc.offers[1]).toEqual({ iceRestart: true });
    expect(sent.filter((s) => s.type === "offer")).toHaveLength(2);
    expect(states).toContain("reconnecting");
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS);
    expect(states[states.length - 1]).toBe("failed");
    session.close();
    expect(pc.closed).toBe(true);
  });

  it("recovering in time cancels the give-up", async () => {
    vi.useFakeTimers();
    const { states, pc } = make("callee");
    pc.setState("disconnected");
    pc.setState("connected");
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS + 1000);
    expect(states[states.length - 1]).toBe("connected");
  });
});

// ---------------------------------------------------------------------------
// getCallMedia
// ---------------------------------------------------------------------------

describe("getCallMedia", () => {
  const err = (name: string) => Object.assign(new Error(name), { name });

  it("permission denied is a clear error", async () => {
    const gum = vi.fn().mockRejectedValue(err("NotAllowedError"));
    await expect(getCallMedia("voice", gum)).rejects.toMatchObject({ kind: "denied", message: expect.stringMatching(/microphone/) });
  });

  it("a camera in use falls back to audio only, with a notice", async () => {
    const stream = new FakeStream(["audio"]);
    const gum = vi.fn().mockRejectedValueOnce(err("NotReadableError")).mockResolvedValueOnce(stream);
    const result = await getCallMedia("video", gum);
    expect(result.stream).toBe(stream);
    expect(result.notice).toMatch(/camera is in use/);
    expect(gum).toHaveBeenLastCalledWith({ audio: true, video: false });
  });

  it("no mediaDevices: unsupported", async () => {
    await expect(getCallMedia("voice", null)).rejects.toBeInstanceOf(CallMediaError);
  });
});

// ---------------------------------------------------------------------------
// CallManager + call screens
// ---------------------------------------------------------------------------

const DEVICE = "tab-test-1111";
const peer = { userId: "u2", name: "Sarah Daily", username: "sarah", avatarUrl: null };

function callView(overrides: Partial<CallView> = {}): CallView {
  return {
    callId: "c1",
    type: "voice",
    status: "ringing",
    direction: "incoming",
    peer,
    startedAt: new Date().toISOString(),
    ringingExpiresAt: new Date(Date.now() + 40_000).toISOString(),
    connectedAt: null,
    endedAt: null,
    durationSeconds: null,
    ...overrides,
  };
}

function setup(opts: { media?: () => Promise<{ stream: MediaStream; notice: string | null }> } = {}) {
  const stream = new FakeStream(["audio", "video"]);
  const getMedia = vi.fn(opts.media ?? (async () => ({ stream: stream as unknown as MediaStream, notice: null })));
  const post = vi.fn(async (path: string, _body?: unknown): Promise<unknown> => {
    if (path === "/api/calls") return { call: callView({ direction: "outgoing", type: "video" }) };
    return { call: callView({ status: "accepted" }) };
  });
  const get = vi.fn(async (path: string): Promise<unknown> => {
    if (path === "/api/calls/active") return { call: null };
    if (path.endsWith("/ice-servers")) return { iceServers: [{ urls: ["stun:stun.test"] }], expiresAt: null };
    return { call: callView() };
  });
  const sendBeacon = vi.fn();
  const notifyIncoming = vi.fn();
  const api = { get, post } as unknown as Parameters<typeof CallManager>[0]["deps"] extends infer D ? D extends { api?: infer A } ? A : never : never;
  const ui = (node: ReactNode) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
  );
  render(ui(<CallManager deps={{ api, deviceId: DEVICE, createPeerConnection: asPc, getMedia, sendBeacon, notifyIncoming }} />));
  return { stream, getMedia, post, get, sendBeacon, notifyIncoming };
}

const incoming = (overrides: Partial<CallView> = {}) =>
  act(() => emitCallEvent("call:incoming", { call: callView(overrides) }));

describe("CallManager", () => {
  it("rings on an incoming call without touching the mic; accept → answer → connected → mute → end releases devices", async () => {
    const user = userEvent.setup();
    const { stream, getMedia, post, notifyIncoming } = setup();
    await incoming();

    expect(await screen.findByText("Incoming voice call")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sarah Daily" })).toBeInTheDocument();
    expect(getMedia).not.toHaveBeenCalled();
    expect(notifyIncoming).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Accept" }));
    expect(getMedia).toHaveBeenCalledWith("voice");
    expect(post).toHaveBeenCalledWith("/api/calls/c1/accept", { deviceId: DEVICE });
    await waitFor(() => expect(FakePeerConnection.instances).toHaveLength(1));
    const pc = lastPc();
    expect(pc.config.iceServers).toEqual([{ urls: ["stun:stun.test"] }]);

    await act(() => emitCallEvent("call:signal", { callId: "c1", toDevice: DEVICE, signal: { type: "offer", sdp: "o" } }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/api/calls/c1/signal", { type: "answer", sdp: "answer-1" }));
    expect(screen.getByText("Connecting…")).toBeInTheDocument();

    act(() => pc.setState("connected"));
    expect(await screen.findByText("0:00")).toBeInTheDocument();
    expect(screen.getByTestId("remote-audio")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Mute" }));
    expect(stream.getAudioTracks()[0]!.enabled).toBe(false);
    expect(screen.getByRole("button", { name: "Unmute" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "End" }));
    expect(post).toHaveBeenCalledWith("/api/calls/c1/end");
    expect(stream.tracks.every((t) => t.stop.mock.calls.length > 0)).toBe(true);
    expect(pc.closed).toBe(true);
    expect(screen.getByText("Call ended")).toBeInTheDocument();
  });

  it("outgoing video call: Ringing… → accepted → sends the offer; local preview is muted", async () => {
    const { getMedia, post } = setup();
    await act(() => useCallStore.getState().actions!.startCall(peer, "video"));

    expect(getMedia).toHaveBeenCalledWith("video");
    expect(post).toHaveBeenCalledWith("/api/calls", { calleeId: "u2", type: "video", deviceId: DEVICE });
    expect(await screen.findByText("Ringing…")).toBeInTheDocument();

    await act(() => emitCallEvent("call:accepted", { callId: "c1", calleeDeviceId: "other-tab" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/api/calls/c1/signal", { type: "offer", sdp: "offer-1" }));
    await act(() => emitCallEvent("call:signal", { callId: "c1", toDevice: DEVICE, signal: { type: "answer", sdp: "a" } }));
    await waitFor(() => expect(lastPc().remoteDescription).toEqual({ type: "answer", sdp: "a" }));

    const local = screen.getByTestId("local-video") as HTMLVideoElement;
    expect(local.muted).toBe(true);
    expect(screen.getByTestId("remote-video")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Camera off" })).toBeInTheDocument();
  });

  it("answered in another tab: this tab stops ringing", async () => {
    setup();
    await incoming();
    expect(await screen.findByText("Incoming voice call")).toBeInTheDocument();
    await act(() => emitCallEvent("call:accepted", { callId: "c1", calleeDeviceId: "some-other-tab" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("signaling for another tab is ignored", async () => {
    const user = userEvent.setup();
    const { post } = setup();
    await incoming();
    await user.click(await screen.findByRole("button", { name: "Accept" }));
    await waitFor(() => expect(FakePeerConnection.instances).toHaveLength(1));
    await act(() => emitCallEvent("call:signal", { callId: "c1", toDevice: "not-me", signal: { type: "offer", sdp: "o" } }));
    expect(lastPc().remoteDescription).toBeNull();
    expect(post).not.toHaveBeenCalledWith("/api/calls/c1/signal", expect.anything());
  });

  it("permission denied on accept: a clear message, and the call is declined", async () => {
    const user = userEvent.setup();
    const { post } = setup({
      media: async () => {
        throw new CallMediaError("denied", "Beryl needs your microphone for calls.");
      },
    });
    await incoming();
    await user.click(await screen.findByRole("button", { name: "Accept" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Beryl needs your microphone for calls.");
    expect(post).toHaveBeenCalledWith("/api/calls/c1/decline");
    expect(post).not.toHaveBeenCalledWith("/api/calls/c1/accept", expect.anything());
  });

  it("busy: the server's refusal is shown and the mic is released", async () => {
    const { stream, post } = setup();
    post.mockImplementationOnce(async () => {
      throw new ApiError(409, "They're on another call.", "busy");
    });
    await act(() => useCallStore.getState().actions!.startCall(peer, "voice"));
    expect(await screen.findByRole("alert")).toHaveTextContent("They're on another call.");
    expect(stream.tracks.every((t) => t.stop.mock.calls.length > 0)).toBe(true);
  });

  it("a missed incoming call says so", async () => {
    setup();
    await incoming();
    await act(() => emitCallEvent("call:ended", { callId: "c1", status: "missed" }));
    expect(await screen.findByText("Missed call")).toBeInTheDocument();
  });

  it("closing the page mid-call hangs up with a beacon and releases the devices", async () => {
    const { stream, sendBeacon } = setup();
    await act(() => useCallStore.getState().actions!.startCall(peer, "voice"));
    await screen.findByText("Ringing…");
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(sendBeacon).toHaveBeenCalledWith("/api/calls/c1/end");
    expect(stream.tracks.every((t) => t.stop.mock.calls.length > 0)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// History + wording
// ---------------------------------------------------------------------------

describe("CallHistory", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows each call with direction, outcome and a call-back button; tabs filter", async () => {
    const user = userEvent.setup();
    const startCall = vi.fn();
    useCallStore.setState({ actions: { startCall } as never });
    const page = {
      items: [
        callView({ callId: "a", status: "missed", direction: "incoming" }),
        callView({ callId: "b", status: "ended", direction: "outgoing", type: "video", durationSeconds: 754, peer: { ...peer, userId: "u3", name: "Alex Carter" } }),
      ],
      nextCursor: null,
    };
    const fetchMock = vi.fn().mockImplementation(async () => ({ ok: true, json: async () => page }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CallHistory />
      </QueryClientProvider>
    );

    expect(await screen.findByText("Alex Carter")).toBeInTheDocument();
    expect(screen.getByText("12:34")).toBeInTheDocument();
    expect(screen.getAllByText("Missed")).toHaveLength(2); // the tab + the missed row
    await user.click(screen.getByRole("button", { name: "Call Alex Carter back (video)" }));
    expect(startCall).toHaveBeenCalledWith(expect.objectContaining({ userId: "u3" }), "video");

    await user.click(screen.getByRole("tab", { name: "Missed" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/calls?filter=missed", expect.anything()));
  });

  it("outcomes and durations read naturally", () => {
    expect(formatCallDuration(5)).toBe("0:05");
    expect(formatCallDuration(3725)).toBe("1:02:05");
    expect(describeCallOutcome({ direction: "outgoing", status: "missed", durationSeconds: null })).toBe("No answer");
    expect(describeCallOutcome({ direction: "incoming", status: "cancelled", durationSeconds: null })).toBe("Missed");
    expect(describeCallOutcome({ direction: "outgoing", status: "busy", durationSeconds: null })).toBe("Busy");
    expect(
      describeNotification({
        notificationId: "n",
        type: "missed_call",
        read: false,
        createdAt: new Date().toISOString(),
        actor: { userId: "u", name: "Ann", username: "ann", avatarUrl: null },
        group: null,
        chatId: null,
        emoji: null,
        callType: "video",
        href: "/calls",
      }).action
    ).toBe("called you (missed video call)");
  });
});
