import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  acquireRealtimeTopic,
  releaseRealtimeTopic,
  onRealtimeTopicsDenied,
  __resetRealtimeAuthForTests,
} from "@/lib/realtime-auth";

function fakeClient() {
  const setAuth = vi.fn();
  return { client: { realtime: { setAuth } } as unknown as SupabaseClient, setAuth };
}

function tokenResponse(topics: string[], denied: string[] = []) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ token: `tok-${topics.join(",")}`, expiresAt: Date.now() + 5 * 60_000, topics, denied }),
  };
}

describe("lib/realtime-auth token manager (Phase 9)", () => {
  beforeEach(() => __resetRealtimeAuthForTests());
  afterEach(() => {
    __resetRealtimeAuthForTests();
    vi.unstubAllGlobals();
  });

  it("fetches a token for the topic, applies it with setAuth, and reuses it while valid", async () => {
    const fetchMock = vi.fn().mockResolvedValue(tokenResponse(["chat:a"]));
    vi.stubGlobal("fetch", fetchMock);
    const { client, setAuth } = fakeClient();

    expect(await acquireRealtimeTopic(client, "chat:a")).toBe(true);
    expect(setAuth).toHaveBeenCalledWith("tok-chat:a");
    expect(JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string)).toEqual({ topics: ["chat:a"] });

    // A second mount of the same topic doesn't need a new token.
    expect(await acquireRealtimeTopic(client, "chat:a")).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("requests one token covering all active topics when a new topic is added", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(tokenResponse(["chat:a"]))
      .mockResolvedValueOnce(tokenResponse(["chat:a", "group:b"]));
    vi.stubGlobal("fetch", fetchMock);
    const { client, setAuth } = fakeClient();

    await acquireRealtimeTopic(client, "chat:a");
    expect(await acquireRealtimeTopic(client, "group:b")).toBe(true);
    expect(JSON.parse((fetchMock.mock.calls[1]![1] as RequestInit).body as string)).toEqual({ topics: ["chat:a", "group:b"] });
    expect(setAuth).toHaveBeenLastCalledWith("tok-chat:a,group:b");

    releaseRealtimeTopic("group:b");
  });

  it("reports a denied topic (403) to listeners and refuses to subscribe", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 403, json: async () => ({}) }));
    const { client, setAuth } = fakeClient();
    const denied = vi.fn();
    onRealtimeTopicsDenied(denied);

    expect(await acquireRealtimeTopic(client, "chat:x")).toBe(false);
    expect(denied).toHaveBeenCalledWith(["chat:x"]);
    expect(setAuth).not.toHaveBeenCalled();
  });

  it("partial grants: only granted topics are joinable, denied ones are reported", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(tokenResponse(["chat:a"], ["group:gone"])));
    const { client } = fakeClient();
    const denied = vi.fn();
    onRealtimeTopicsDenied(denied);

    const [a, gone] = await Promise.all([acquireRealtimeTopic(client, "chat:a"), acquireRealtimeTopic(client, "group:gone")]);
    expect(a).toBe(true);
    expect(gone).toBe(false);
    expect(denied).toHaveBeenCalledWith(["group:gone"]);
  });

  it("stops asking (and doesn't subscribe) when the server says realtime isn't configured (503)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 503, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
    const { client } = fakeClient();

    expect(await acquireRealtimeTopic(client, "chat:a")).toBe(false);
    expect(await acquireRealtimeTopic(client, "chat:b")).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
