import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render } from "@testing-library/react";
import { PresenceHeartbeat } from "@/components/presence/presence-heartbeat";

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

function pageHide(persisted: boolean) {
  const event = new Event("pagehide") as Event & { persisted: boolean };
  Object.defineProperty(event, "persisted", { value: persisted });
  window.dispatchEvent(event);
}

describe("PresenceHeartbeat (Phase 9 bugfix)", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let beacon: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    fetchMock = vi.fn().mockResolvedValue({ ok: true });
    beacon = vi.fn().mockReturnValue(true);
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: beacon });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const heartbeats = () => fetchMock.mock.calls.filter(([url]) => url === "/api/presence/heartbeat").length;

  it("pings immediately while visible", () => {
    render(<PresenceHeartbeat />);
    expect(heartbeats()).toBe(1);
  });

  it("a hidden tab stops pinging but is NOT marked offline (transient hides don't flip presence)", () => {
    render(<PresenceHeartbeat />);
    setVisibility("hidden");
    expect(beacon).not.toHaveBeenCalled();
    setVisibility("visible");
    expect(heartbeats()).toBe(2); // pings again right away on return
  });

  it("backs off after a 429 instead of pinging again right away", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockResolvedValueOnce({ ok: false, status: 429 });
      render(<PresenceHeartbeat />);
      await vi.advanceTimersByTimeAsync(0);
      expect(heartbeats()).toBe(1);

      setVisibility("hidden");
      setVisibility("visible"); // tab return during the back-off: no immediate retry
      await vi.advanceTimersByTimeAsync(45_000); // the regular interval is skipped too
      expect(heartbeats()).toBe(1);

      await vi.advanceTimersByTimeAsync(45_000); // past the 60 s back-off
      expect(heartbeats()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("an actual unload sends the offline beacon; entering the back/forward cache doesn't", () => {
    render(<PresenceHeartbeat />);
    pageHide(true);
    expect(beacon).not.toHaveBeenCalled();
    pageHide(false);
    expect(beacon).toHaveBeenCalledWith("/api/presence/offline");
  });
});
