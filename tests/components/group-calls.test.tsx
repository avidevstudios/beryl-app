import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { CallManager } from "@/components/calls/call-manager";
import { GroupCallBanner } from "@/components/calls/group-call-banner";
import { CallHistory } from "@/components/calls/call-history";
import { MeshTopology, shouldOffer } from "@/lib/calls/group-topology";
import { emitCallEvent } from "@/lib/calls/call-events";
import { ApiError } from "@/lib/api-client";
import { describeNotification } from "@/lib/notifications";
import { useCallStore } from "@/store/call-store";
import type { CallView, GroupCallParticipant, GroupCallSummary } from "@/types/api";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

// ---------------------------------------------------------------------------
// Fakes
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
  remoteDescription: RTCSessionDescriptionInit | null = null;
  connectionState: RTCPeerConnectionState = "new";
  closed = false;
  offers = 0;
  ontrack: ((e: { streams: unknown[]; track: unknown }) => void) | null = null;
  onicecandidate: ((e: { candidate: unknown }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  constructor(public config: RTCConfiguration) {
    FakePeerConnection.instances.push(this);
  }
  addTrack() {}
  async createOffer() {
    this.offers++;
    return { type: "offer" as const, sdp: `offer-${FakePeerConnection.instances.indexOf(this)}` };
  }
  async createAnswer() {
    return { type: "answer" as const, sdp: "answer" };
  }
  async setLocalDescription() {}
  async setRemoteDescription(d: RTCSessionDescriptionInit) {
    this.remoteDescription = d;
  }
  async addIceCandidate() {}
  close() {
    this.closed = true;
  }
  setState(state: RTCPeerConnectionState) {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
}

const asPc = (config: RTCConfiguration) => new FakePeerConnection(config) as unknown as RTCPeerConnection;

beforeEach(() => {
  FakePeerConnection.instances = [];
  useCallStore.setState({ call: null, actions: null });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// Mesh topology
// ---------------------------------------------------------------------------

describe("MeshTopology", () => {
  it("the smaller user id offers — never both — and early signals wait for the peer", async () => {
    expect(shouldOffer("a", "b")).toBe(true);
    expect(shouldOffer("b", "a")).toBe(false);

    const sent: { to: string; type: string }[] = [];
    const mesh = new MeshTopology("u-b", new FakeStream(["audio"]) as unknown as MediaStream, [], {
      createPeerConnection: asPc,
      sendSignal: async (to, signal) => {
        sent.push({ to, type: signal.type });
      },
      onRemoteStream: () => {},
      onPeerState: () => {},
    });

    mesh.addPeer("u-a"); // u-a < u-b: they offer
    mesh.addPeer("u-c"); // u-b < u-c: we offer
    await waitFor(() => expect(sent).toEqual([{ to: "u-c", type: "offer" }]));

    await mesh.handleSignal("u-d", { type: "offer", sdp: "early" }); // before we know u-d joined
    expect(mesh.peers()).toEqual(["u-a", "u-c"]);
    mesh.addPeer("u-d");
    await waitFor(() => expect(sent).toContainEqual({ to: "u-d", type: "answer" }));

    const pcForA = FakePeerConnection.instances[0]!;
    mesh.removePeer("u-a");
    expect(pcForA.closed).toBe(true);
    expect(mesh.peers()).toEqual(["u-c", "u-d"]);
    mesh.close();
    expect(FakePeerConnection.instances.every((pc) => pc.closed)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// CallManager — group calls
// ---------------------------------------------------------------------------

const ME = "u-b";
const person = (userId: string, name: string, extra: Partial<GroupCallParticipant> = {}): GroupCallParticipant => ({
  userId,
  name,
  username: name.toLowerCase(),
  avatarUrl: null,
  muted: false,
  cameraOff: false,
  joinedAt: new Date().toISOString(),
  ...extra,
});
const summary = (participants: GroupCallParticipant[], overrides: Partial<GroupCallSummary> = {}): GroupCallSummary => ({
  callId: "gc1",
  groupId: "g1",
  groupName: "Team",
  groupAvatarUrl: null,
  type: "voice",
  startedBy: person(ME, "Bea"),
  startedAt: new Date().toISOString(),
  participants,
  maxParticipants: 4,
  ...overrides,
});

function setup(opts: { startError?: ApiError } = {}) {
  const stream = new FakeStream(["audio", "video"]);
  const getMedia = vi.fn(async () => ({ stream: stream as unknown as MediaStream, notice: null }));
  const post = vi.fn(async (path: string, _body?: unknown): Promise<unknown> => {
    if (path === "/api/groups/g1/call") {
      if (opts.startError) throw opts.startError;
      return { call: summary([person(ME, "Bea")]), viewerId: ME };
    }
    if (path === "/api/calls/gc1/join") return { call: summary([person("u-a", "Ann"), person(ME, "Bea")]), viewerId: ME };
    return { ok: true };
  });
  const get = vi.fn(async (path: string): Promise<unknown> => {
    if (path === "/api/calls/active") return { call: null };
    if (path.endsWith("/ice-servers")) return { iceServers: [], expiresAt: null };
    if (path === "/api/groups/g1/call") return { call: summary([person("u-a", "Ann")]) };
    return {};
  });
  const api = { get, post };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CallManager
        deps={{
          api: api as never,
          deviceId: "tab-test-1111",
          createPeerConnection: asPc,
          getMedia,
          sendBeacon: vi.fn(),
          notifyIncoming: vi.fn(),
          selfId: () => ME,
        }}
      />
    </QueryClientProvider>
  );
  return { stream, getMedia, post, get };
}

const state = (call: GroupCallSummary | null) => act(() => emitCallEvent("group-call:state", { groupId: "g1", call }));

describe("CallManager — group calls", () => {
  it("start → waiting → peers join (grid, offers by id order) → mute → a peer leaves → leave releases devices", async () => {
    const user = userEvent.setup();
    const { stream, post } = setup();
    await act(() => useCallStore.getState().actions!.startGroupCall({ groupId: "g1", name: "Team", avatarUrl: null }, "voice"));

    expect(post).toHaveBeenCalledWith("/api/groups/g1/call", { type: "voice", deviceId: "tab-test-1111" });
    expect(await screen.findByText(/Waiting for others/)).toBeInTheDocument();
    expect(screen.getByTestId("tile-self")).toBeInTheDocument();

    // Cat joins: u-b < u-c, so we make the offer.
    await state(summary([person(ME, "Bea"), person("u-c", "Cat")]));
    expect(await screen.findByRole("group", { name: "Cat" })).toBeInTheDocument();
    await waitFor(() => expect(post).toHaveBeenCalledWith("/api/calls/gc1/signal", expect.objectContaining({ type: "offer", to: "u-c" })));

    // Ann joins, muted: u-a < u-b, so she offers and we answer.
    await state(summary([person("u-a", "Ann", { muted: true }), person(ME, "Bea"), person("u-c", "Cat")]));
    expect(await screen.findByRole("group", { name: "Ann, muted" })).toBeInTheDocument();
    expect(screen.getByText(/3 in call/)).toBeInTheDocument();
    await act(() => emitCallEvent("call:signal", { callId: "gc1", from: "u-a", toDevice: "tab-test-1111", signal: { type: "offer", sdp: "o" } }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/api/calls/gc1/signal", { type: "answer", sdp: "answer", to: "u-a" }));
    expect(FakePeerConnection.instances).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Mute" }));
    expect(stream.getAudioTracks()[0]!.enabled).toBe(false);
    expect(post).toHaveBeenCalledWith("/api/calls/gc1/heartbeat", { muted: true, cameraOff: false });

    // Cat leaves: their tile and connection go.
    const pcForCat = FakePeerConnection.instances[0]!;
    await state(summary([person("u-a", "Ann", { muted: true }), person(ME, "Bea")]));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Cat" })).not.toBeInTheDocument());
    expect(pcForCat.closed).toBe(true);

    await user.click(screen.getByRole("button", { name: "Leave" }));
    expect(post).toHaveBeenCalledWith("/api/calls/gc1/end");
    expect(stream.tracks.every((t) => t.stop.mock.calls.length > 0)).toBe(true);
    expect(FakePeerConnection.instances.every((pc) => pc.closed)).toBe(true);
  });

  it("starting while a call is going joins it instead", async () => {
    const { post } = setup({ startError: new ApiError(409, "There's already a call in this group — join it instead.", "call_in_progress") });
    await act(() => useCallStore.getState().actions!.startGroupCall({ groupId: "g1", name: "Team", avatarUrl: null }, "video"));
    expect(post).toHaveBeenCalledWith("/api/calls/gc1/join", { deviceId: "tab-test-1111" });
    expect(await screen.findByRole("group", { name: "Ann" })).toBeInTheDocument();
  });

  it("a group call rings; Accept joins it (mic only now); joining from another tab stops this one ringing", async () => {
    const user = userEvent.setup();
    const { getMedia, post } = setup();
    const ring: CallView = {
      callId: "gc1",
      type: "voice",
      status: "ringing",
      direction: "incoming",
      peer: { userId: "u-a", name: "Ann", username: "ann", avatarUrl: null },
      startedAt: new Date().toISOString(),
      ringingExpiresAt: new Date(Date.now() + 40_000).toISOString(),
      connectedAt: null,
      endedAt: null,
      durationSeconds: null,
      group: { groupId: "g1", name: "Team", avatarUrl: null },
      participantCount: 1,
    };
    await act(() => emitCallEvent("call:incoming", { call: ring }));
    expect(await screen.findByText("Ann started a group voice call")).toBeInTheDocument();
    expect(getMedia).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Accept" }));
    expect(post).toHaveBeenCalledWith("/api/calls/gc1/join", { deviceId: "tab-test-1111" });
    expect(post).not.toHaveBeenCalledWith("/api/calls/gc1/accept", expect.anything());
    await user.click(await screen.findByRole("button", { name: "Leave" }));

    // Ringing again, but we join from another tab:
    await act(() => emitCallEvent("call:incoming", { call: { ...ring, callId: "gc1" } }));
    await waitFor(() => expect(screen.getByText("Ann started a group voice call")).toBeInTheDocument());
    await state(summary([person("u-a", "Ann"), person(ME, "Bea")]));
    await waitFor(() => expect(screen.queryByText("Ann started a group voice call")).not.toBeInTheDocument());
  });

  it("dropped from the call (e.g. removed from the group): the call ends and devices are released", async () => {
    const { stream } = setup();
    await act(() => useCallStore.getState().actions!.startGroupCall({ groupId: "g1", name: "Team", avatarUrl: null }, "voice"));
    await screen.findByText(/Waiting for others/);
    await state(summary([person("u-a", "Ann")])); // we're no longer listed
    expect(await screen.findByText("Call ended")).toBeInTheDocument();
    expect(stream.tracks.every((t) => t.stop.mock.calls.length > 0)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Banner, history, wording
// ---------------------------------------------------------------------------

function withClient(node: ReactNode) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);
}

describe("GroupCallBanner", () => {
  it("shows the ongoing call with a Join button; a full call can't be joined", async () => {
    const user = userEvent.setup();
    const joinGroupCall = vi.fn();
    useCallStore.setState({ actions: { joinGroupCall } as never });
    let current = summary([person("u-a", "Ann"), person("u-c", "Cat")], { type: "video" });
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => ({ ok: true, json: async () => ({ call: current }) })));
    const { unmount } = withClient(<GroupCallBanner groupId="g1" />);

    expect(await screen.findByText(/Ongoing video call · 2 of 4 in call/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Join" }));
    expect(joinGroupCall).toHaveBeenCalledWith(current);
    unmount();

    current = summary([person("u-a", "A"), person("u-c", "C"), person("u-d", "D"), person("u-e", "E")]);
    withClient(<GroupCallBanner groupId="g1" />);
    expect(await screen.findByRole("button", { name: "Full" })).toBeDisabled();
  });
});

describe("CallHistory — group calls", () => {
  it("shows the group, who started it, how many joined, and calls the group again", async () => {
    const user = userEvent.setup();
    const startGroupCall = vi.fn();
    useCallStore.setState({ actions: { startGroupCall } as never });
    const item: CallView = {
      callId: "gc9",
      type: "video",
      status: "missed",
      direction: "incoming",
      peer: { userId: "u-a", name: "Ann", username: "ann", avatarUrl: null },
      startedAt: new Date().toISOString(),
      ringingExpiresAt: null,
      connectedAt: null,
      endedAt: new Date().toISOString(),
      durationSeconds: 300,
      group: { groupId: "g1", name: "Team", avatarUrl: null },
      participantCount: 3,
    };
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => ({ ok: true, json: async () => ({ items: [item], nextCursor: null }) })));
    withClient(<CallHistory />);

    expect(await screen.findByText("Team")).toBeInTheDocument();
    expect(screen.getByText("Ann, 3 people")).toBeInTheDocument();
    expect(screen.getAllByText("Missed")).toHaveLength(2); // tab + row
    await user.click(screen.getByRole("button", { name: "Call Team again (video)" }));
    expect(startGroupCall).toHaveBeenCalledWith({ groupId: "g1", name: "Team", avatarUrl: null }, "video");
  });

  it("words the missed group call notification", () => {
    expect(
      describeNotification({
        notificationId: "n",
        type: "missed_group_call",
        read: false,
        createdAt: new Date().toISOString(),
        actor: { userId: "u", name: "Ann", username: "ann", avatarUrl: null },
        group: { groupId: "g1", name: "Team" },
        chatId: null,
        emoji: null,
        callType: "voice",
        href: "/calls",
      }).action
    ).toBe("started a voice call in Team — missed");
  });
});
