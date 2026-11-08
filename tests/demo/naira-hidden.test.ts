import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { Types } from "mongoose";

vi.mock("@/server/lib/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/lib/session")>()),
  getCurrentSession: vi.fn(),
  getCurrentUserId: vi.fn(),
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));

import { getCurrentSession, getCurrentUserId } from "@/server/lib/session";
import { GET as nairaSummaryRoute } from "@/app/api/beryva/naira/route";
import { GET as nairaBanksRoute } from "@/app/api/beryva/naira/banks/route";
import NairaLayout from "@/app/(app)/(beryva)/wallet/naira/layout";
import { isDemoBlockedMoneyWrite, isDemoHiddenMoneyRoute } from "@/server/demo/guard";
import { showNairaCard } from "@/components/beryva/naira/naira-card";
import { realUser, visitorUser } from "@/tests/demo/helpers";

// Phase DEMO: naira isn't part of the demo. A demo account never sees the naira card,
// can't open a naira page, and the naira API refuses it even for reads.

const sessionId = () => new Types.ObjectId().toString();
const get = (path: string) => new NextRequest(`https://bitkorra.example${path}`);

beforeEach(() => {
  vi.stubEnv("BERYVA_ENABLED", "true");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(getCurrentSession).mockReset();
  vi.mocked(getCurrentUserId).mockReset();
});

describe("naira is hidden from demo accounts", () => {
  it("the guard covers every naira route and every method, and nothing else", () => {
    expect(isDemoHiddenMoneyRoute("/api/beryva/naira")).toBe(true);
    expect(isDemoHiddenMoneyRoute("/api/beryva/naira/banks")).toBe(true);
    expect(isDemoHiddenMoneyRoute("/api/beryva/naira/ops/0123456789abcdef01234567")).toBe(true);
    expect(isDemoHiddenMoneyRoute("/api/beryva/nairaish")).toBe(false);
    expect(isDemoHiddenMoneyRoute("/api/beryva/history")).toBe(false);
    expect(isDemoHiddenMoneyRoute("/api/beryva/keys/assets")).toBe(false);
    // Writes elsewhere keep their own rule.
    expect(isDemoBlockedMoneyWrite("/api/beryva/naira", "GET")).toBe(false);
  });

  it("the naira API refuses a demo account's reads with the demo message", async () => {
    const visitor = await visitorUser();
    vi.mocked(getCurrentSession).mockResolvedValue({ userId: visitor._id.toString(), sessionId: sessionId() } as never);
    for (const res of [await nairaSummaryRoute(get("/api/beryva/naira")), await nairaBanksRoute(get("/api/beryva/naira/banks"))]) {
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(JSON.stringify(body)).toContain("demo_account");
    }
  });

  it("a real account still reaches the naira API", async () => {
    const real = await realUser();
    vi.mocked(getCurrentSession).mockResolvedValue({ userId: real._id.toString(), sessionId: sessionId() } as never);
    const res = await nairaBanksRoute(get("/api/beryva/naira/banks"));
    // Not opened BitKorra yet, so naira itself answers; the demo guard doesn't.
    expect(JSON.stringify(await res.json())).not.toContain("demo_account");
  });

  it("the naira pages send a demo account back to the wallet, and let a real account in", async () => {
    const visitor = await visitorUser();
    vi.mocked(getCurrentUserId).mockResolvedValue(visitor._id.toString());
    await expect(NairaLayout({ children: "naira" })).rejects.toThrow("redirect:/wallet");

    const real = await realUser();
    vi.mocked(getCurrentUserId).mockResolvedValue(real._id.toString());
    await expect(NairaLayout({ children: "naira" })).resolves.toBe("naira");
  });

  it("the wallet home shows the naira card to an unlocked wallet, never to a demo account", () => {
    expect(showNairaCard({ hasWallet: true, unlocked: true })).toBe(true);
    expect(showNairaCard({ hasWallet: true, unlocked: true, demo: false })).toBe(true);
    expect(showNairaCard({ hasWallet: true, unlocked: true, demo: true })).toBe(false);
    expect(showNairaCard({ hasWallet: true, unlocked: false })).toBe(false);
    expect(showNairaCard({ hasWallet: false, unlocked: false })).toBe(false);
  });
});
