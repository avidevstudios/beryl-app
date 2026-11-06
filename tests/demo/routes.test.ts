import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/server/lib/session", async (importOriginal) => {
  const m = await importOriginal<typeof import("@/server/lib/session")>();
  return { ...m, getCurrentSession: vi.fn(), getCurrentUserId: vi.fn(), setSessionCookie: vi.fn() };
});

import { getCurrentSession, getCurrentUserId, setSessionCookie } from "@/server/lib/session";
import { GET as handoffRoute } from "@/app/api/handoff/route";
import { GET as enterRoute } from "@/app/api/demo/enter/route";
import { POST as signInWalletRoute } from "@/app/api/settings/sign-in/wallets/route";
import { POST as signInEmailCodeRoute } from "@/app/api/settings/sign-in/email/code/route";
import { POST as uploadRoute } from "@/app/api/uploads/sign/route";
import { POST as phoneRoute } from "@/app/api/profile/phone/request/route";
import { POST as linkNonceRoute } from "@/app/api/beryva/wallets/nonce/route";
import { POST as nairaAccountRoute } from "@/app/api/beryva/naira/account/route";
import { DemoHandoff } from "@/models/demo/DemoHandoff";
import { User } from "@/models/User";
import { runDailyJobs } from "@/server/services/platform/cron.service";
import { realUser, visitorUser } from "@/tests/demo/helpers";

// Phase DEMO: the routes' gates.

const session = (userId: string) => ({ userId, sessionId: "0123456789abcdef01234567" });
const signedInAs = (userId: string | null) => {
  vi.mocked(getCurrentUserId).mockResolvedValue(userId);
  vi.mocked(getCurrentSession).mockResolvedValue(userId ? session(userId) : null);
};
const post = (path: string, body: unknown = {}) => new NextRequest(`https://beryl.example${path}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_BITKORRA_URL", "https://bitkorra.example");
  vi.stubEnv("NEXT_PUBLIC_BERYL_URL", "https://beryl.example");
  vi.stubEnv("BERYVA_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(setSessionCookie).mockReset();
});

describe("/api/handoff: links to the other app", () => {
  it("a real account goes straight to the page on the other app", async () => {
    const real = await realUser();
    signedInAs(real._id.toString());
    const res = await handoffRoute(new NextRequest("https://beryl.example/api/handoff?next=%2Fwallet%2Fsend%3Fchat%3D1"));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://bitkorra.example/wallet/send?chat=1");
    expect(await DemoHandoff.countDocuments({})).toBe(0);
  });

  it("a demo account takes a one-time code along", async () => {
    const v = await visitorUser();
    signedInAs(v._id.toString());
    const res = await handoffRoute(new NextRequest("https://beryl.example/api/handoff?next=%2Fwallet"));
    const to = new URL(res.headers.get("location")!);
    expect(to.origin).toBe("https://bitkorra.example");
    expect(to.pathname).toBe("/api/demo/enter");
    expect(to.searchParams.get("next")).toBe("/wallet");
    expect(to.searchParams.get("code")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("never goes to a third site", async () => {
    signedInAs(null);
    for (const next of ["https://evil.example/x", "//evil.example/x", "/\\evil.example"]) {
      const res = await handoffRoute(new NextRequest(`https://beryl.example/api/handoff?next=${encodeURIComponent(next)}`));
      expect(new URL(res.headers.get("location")!).origin).toBe("https://bitkorra.example");
    }
  });

  it("arriving with a live code signs the demo account in; a bad one only goes to sign-in", async () => {
    const v = await visitorUser();
    signedInAs(v._id.toString());
    const link = new URL((await handoffRoute(new NextRequest("https://beryl.example/api/handoff?next=%2Fwallet"))).headers.get("location")!);
    const arrive = await enterRoute(new NextRequest(`https://bitkorra.example${link.pathname}${link.search}`));
    expect(arrive.headers.get("location")).toBe("https://bitkorra.example/wallet");
    expect(setSessionCookie).toHaveBeenCalledTimes(1);
    const again = await enterRoute(new NextRequest(`https://bitkorra.example${link.pathname}${link.search}`));
    expect(again.headers.get("location")).toBe("https://bitkorra.example/login?demo=expired");
    expect(setSessionCookie).toHaveBeenCalledTimes(1);
  });
});

describe("what a demo account can't change", () => {
  it("how it signs in: no wallet or email can be added", async () => {
    const v = await visitorUser();
    signedInAs(v._id.toString());
    for (const route of [signInWalletRoute, signInEmailCodeRoute]) {
      const res = await route(post("/api/settings/sign-in/x", { chain: "ethereum", message: "m", signature: "s", email: "a@b.example" }));
      expect(res.status).toBe(403);
      expect((await res.json()).error.code).toBe("demo_account");
    }
  });

  it("uploads, texts to a phone, linking outside wallets and naira", async () => {
    const v = await visitorUser();
    signedInAs(v._id.toString());
    expect((await uploadRoute(post("/api/uploads/sign", { purpose: "profile_photo" }))).status).toBe(403);
    expect((await phoneRoute(post("/api/profile/phone/request", { phoneNumber: "+2348000000000" }))).status).toBe(403);
    expect((await linkNonceRoute(post("/api/beryva/wallets/nonce", { address: "0x58A57ed9d8d624cBD12e2C467D34787555bB1b25" }))).status).toBe(403);
    expect((await nairaAccountRoute(post("/api/beryva/naira/account"))).status).toBe(403);
  });

  it("a real account isn't affected by any of it", async () => {
    const real = await realUser();
    signedInAs(real._id.toString());
    const res = await signInEmailCodeRoute(post("/api/settings/sign-in/email/code", { email: "not-an-email" }));
    expect(res.status).not.toBe(403);
  });
});

describe("the daily job", () => {
  it("deletes demo accounts past their 24 hours, on either app", async () => {
    const old = await visitorUser(-1000);
    const live = await visitorUser();
    const results = await runDailyJobs("beryl");
    expect(results.find((r) => r.job === "demo-cleanup")).toMatchObject({ ok: true, detail: "1 expired demo account(s) deleted" });
    expect(await User.exists({ _id: old._id })).toBeNull();
    expect(await User.exists({ _id: live._id })).toBeTruthy();
  });
});
