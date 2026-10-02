import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

type SubscribeCallback = (status: string, err?: Error) => void;

interface FakeChannel {
  topic: string;
  on: ReturnType<typeof vi.fn>;
  subscribe: ReturnType<typeof vi.fn>;
  emit: SubscribeCallback;
}

const channels: FakeChannel[] = [];
const removeChannel = vi.fn();
const fakeClient = {
  channel: vi.fn((topic: string) => {
    let callback: SubscribeCallback = () => {};
    const ch: FakeChannel = {
      topic,
      on: vi.fn(() => ch),
      subscribe: vi.fn((cb: SubscribeCallback) => {
        callback = cb;
        return ch;
      }),
      emit: (status, err) => callback(status, err),
    };
    channels.push(ch);
    return ch;
  }),
  removeChannel,
};

const auth = vi.hoisted(() => ({
  acquire: vi.fn(),
  confirm: vi.fn(),
  release: vi.fn(),
  deniedListeners: new Set<(topics: string[]) => void>(),
}));

vi.mock("@/lib/supabase-client", () => ({ getSupabaseClient: () => fakeClient }));
vi.mock("@/lib/realtime-auth", () => ({
  acquireRealtimeTopic: auth.acquire,
  confirmRealtimeTopic: auth.confirm,
  releaseRealtimeTopic: auth.release,
  onRealtimeTopicsDenied: (listener: (topics: string[]) => void) => {
    auth.deniedListeners.add(listener);
    return () => auth.deniedListeners.delete(listener);
  },
}));

import { useRealtimeChannel, realtimeRetryDelay } from "@/hooks/use-realtime-channel";

async function mountJoined(topic = "chat:a", handlers = {}) {
  const view = renderHook(() => useRealtimeChannel(topic, handlers));
  await act(async () => {}); // let acquireRealtimeTopic resolve
  return view;
}

describe("useRealtimeChannel join retry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    channels.length = 0;
    fakeClient.channel.mockClear();
    removeChannel.mockClear();
    auth.acquire.mockReset().mockResolvedValue(true);
    auth.confirm.mockReset().mockResolvedValue(true);
    auth.release.mockReset();
    auth.deniedListeners.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("backs off exponentially, capped at 30s", () => {
    expect([0, 1, 2, 3, 4, 5, 10].map(realtimeRetryDelay)).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  });

  it("re-joins on a fresh channel after a timed-out join, with growing delays", async () => {
    await mountJoined();
    expect(channels).toHaveLength(1);

    act(() => channels[0]!.emit("TIMED_OUT"));
    expect(removeChannel).toHaveBeenCalledWith(channels[0]);

    await act(async () => vi.advanceTimersByTime(999));
    expect(channels).toHaveLength(1);
    await act(async () => vi.advanceTimersByTime(1));
    expect(auth.confirm).toHaveBeenCalledWith(fakeClient, "chat:a");
    expect(channels).toHaveLength(2);
    expect(fakeClient.channel).toHaveBeenLastCalledWith("chat:a", { config: { private: true } });

    // Second failure (an error this time) waits 2s.
    act(() => channels[1]!.emit("CHANNEL_ERROR", new Error("boom")));
    await act(async () => vi.advanceTimersByTime(1999));
    expect(channels).toHaveLength(2);
    await act(async () => vi.advanceTimersByTime(1));
    expect(channels).toHaveLength(3);
  });

  it("re-registers broadcast handlers on the retried channel", async () => {
    const onMessage = vi.fn();
    await mountJoined("chat:a", { "message:new": onMessage });
    act(() => channels[0]!.emit("TIMED_OUT"));
    await act(async () => vi.advanceTimersByTime(1000));

    const [, filter, listener] = channels[1]!.on.mock.calls[0]!;
    expect(filter).toEqual({ event: "message:new" });
    listener({ payload: { id: 1 } });
    expect(onMessage).toHaveBeenCalledWith({ id: 1 });
  });

  it("resets the backoff after a successful join", async () => {
    await mountJoined();
    act(() => channels[0]!.emit("TIMED_OUT"));
    await act(async () => vi.advanceTimersByTime(1000));
    act(() => channels[1]!.emit("SUBSCRIBED"));

    act(() => channels[1]!.emit("CHANNEL_ERROR"));
    await act(async () => vi.advanceTimersByTime(1000));
    expect(channels).toHaveLength(3);
  });

  it("stops retrying when the token no longer permits the topic", async () => {
    await mountJoined();
    auth.confirm.mockResolvedValue(false);
    act(() => channels[0]!.emit("CHANNEL_ERROR"));
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(channels).toHaveLength(1);
  });

  it("cancels a pending retry when the topic is denied or the hook unmounts", async () => {
    const denied = await mountJoined();
    act(() => channels[0]!.emit("TIMED_OUT"));
    act(() => auth.deniedListeners.forEach((l) => l(["chat:a"])));
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(channels).toHaveLength(1);
    denied.unmount();

    const unmounted = await mountJoined("chat:b");
    act(() => channels[1]!.emit("TIMED_OUT"));
    unmounted.unmount();
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(channels).toHaveLength(2);
    expect(auth.release).toHaveBeenCalledWith("chat:b");
  });

  it("ignores status callbacks from a channel it already replaced", async () => {
    await mountJoined();
    act(() => channels[0]!.emit("TIMED_OUT"));
    await act(async () => vi.advanceTimersByTime(1000));
    act(() => channels[0]!.emit("CHANNEL_ERROR")); // stale
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(channels).toHaveLength(2);
  });
});
