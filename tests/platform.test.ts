import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { bearerMatches, missingEnv, readiness, REQUIRED_ENV } from "@/server/services/platform/health.service";
import { runDailyJobs } from "@/server/services/platform/cron.service";
import { GET as cronRoute } from "@/app/api/cron/daily/route";
import { GET as healthRoute } from "@/app/api/health/route";
import { isKeyPageUrl, scrubBreadcrumb, scrubEvent, stripQuery } from "@/lib/sentry-scrub";
import type { ErrorEvent } from "@sentry/nextjs";
import { APP_BRAND } from "@/lib/brand";

// Phase S-1: health checks, the daily cron job and error-tracking scrubbing.
// The route test runs no real job (they reach the test networks): with no list given, the list is empty.
vi.mock("@/server/services/platform/cron.service", async (importOriginal) => {
  const m = await importOriginal<typeof import("@/server/services/platform/cron.service")>();
  return { ...m, runDailyJobs: (brand?: Parameters<typeof m.runDailyJobs>[0], jobs?: Parameters<typeof m.runDailyJobs>[1]) => m.runDailyJobs(brand, jobs ?? []) };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const SECRET = "c".repeat(40);

describe("health", () => {
  it("liveness answers without the database and says which app it is", async () => {
    const res = healthRoute();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.app).toBe(APP_BRAND);
  });

  it("readiness checks the database and names missing settings only for the secret holder", async () => {
    const open = await readiness({ showMissing: false });
    expect(open.checks.database).toBe("ok");
    expect(open.missing).toBeUndefined();
    const full = await readiness({ showMissing: true });
    expect(Array.isArray(full.missing)).toBe(true);
  });

  it("each app has its own required settings, and BitKorra needs the money and passkey ones", () => {
    expect(REQUIRED_ENV.bitkorra).toEqual(expect.arrayContaining(["BERYVA_RP_ID", "BERYVA_ORIGIN", "BERYVA_OPRF_KEY_ENCRYPTION_KEY", "ADMIN_RP_ID", "NEXT_PUBLIC_BERYL_URL"]));
    expect(REQUIRED_ENV.beryl).toContain("NEXT_PUBLIC_BITKORRA_URL");
    expect(REQUIRED_ENV.beryl).not.toContain("BERYVA_OPRF_KEY_ENCRYPTION_KEY");
    const all = Object.fromEntries(REQUIRED_ENV.bitkorra.map((n) => [n, "set"]));
    expect(missingEnv("bitkorra", all)).toEqual([]);
    expect(missingEnv("bitkorra", { ...all, BERYVA_RP_ID: " " })).toEqual(["BERYVA_RP_ID"]);
  });
});

describe("cron secret", () => {
  it("matches only the exact bearer secret, and never a short one", () => {
    expect(bearerMatches(`Bearer ${SECRET}`, SECRET)).toBe(true);
    expect(bearerMatches(`Bearer ${SECRET}x`, SECRET)).toBe(false);
    expect(bearerMatches(null, SECRET)).toBe(false);
    expect(bearerMatches("Bearer short", "short")).toBe(false);
    expect(bearerMatches("Bearer ", undefined)).toBe(false);
  });

  it("the cron route refuses anyone without it", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    const res = await cronRoute(new NextRequest("https://app.example/api/cron/daily", { headers: { authorization: "Bearer nope" } }));
    expect(res.status).toBe(401);
  });

  it("with it, the run reports which app ran and how each job went", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    const res = await cronRoute(new NextRequest("https://app.example/api/cron/daily", { headers: { authorization: `Bearer ${SECRET}` } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ app: APP_BRAND, ok: true, results: [] });
  });
});

describe("daily jobs", () => {
  it("one failing job doesn't stop the others, and each says how it went", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const ran: string[] = [];
    const results = await runDailyJobs("bitkorra", [
      { name: "a", run: async () => (ran.push("a"), "fine") },
      { name: "b", run: async () => { ran.push("b"); throw new Error("RPC down"); } },
      { name: "c", run: async () => (ran.push("c"), undefined) },
    ]);
    expect(ran).toEqual(["a", "b", "c"]);
    expect(results.map((r) => [r.job, r.ok, r.detail])).toEqual([
      ["a", true, "fine"],
      ["b", false, "RPC down"],
      ["c", true, undefined],
    ]);
  });
});

describe("error tracking scrubbing", () => {
  const event = (over: Partial<ErrorEvent> = {}): ErrorEvent => ({ type: undefined, ...over }) as ErrorEvent;

  it("never reports anything from a key page", () => {
    expect(isKeyPageUrl("https://bitkorra.example/wallet/keys/unlock?next=/wallet")).toBe(true);
    expect(isKeyPageUrl("/wallet/keys")).toBe(true);
    expect(isKeyPageUrl("/wallet/keysmith")).toBe(false);
    expect(scrubEvent(event(), "https://bitkorra.example/wallet/keys/phrase")).toBeNull();
    expect(scrubEvent(event({ request: { url: "https://bitkorra.example/wallet/keys/send/abc" } }))).toBeNull();
  });

  it("drops cookies, headers, bodies, query strings and the user", () => {
    const out = scrubEvent(
      event({
        request: { url: "https://bitkorra.example/wallet/send?to=0xabc&amount=1", method: "POST", cookies: { session: "s" }, headers: { cookie: "s" }, data: { amount: 1 } },
        user: { id: "u1", email: "ada@example.com" },
      }),
      "https://bitkorra.example/wallet/send"
    )!;
    expect(out.request).toEqual({ url: "https://bitkorra.example/wallet/send", method: "POST" });
    expect(out.user).toBeUndefined();
    expect(out.tags?.brand).toBe(APP_BRAND);
  });

  it("keeps navigation and fetch breadcrumbs as paths only, and drops console lines", () => {
    expect(scrubBreadcrumb({ category: "console", message: "phrase: ..." })).toBeNull();
    expect(scrubBreadcrumb({ category: "fetch", data: { url: "/api/beryva/sends?x=1", method: "POST" } })?.data).toEqual({ url: "/api/beryva/sends", method: "POST" });
    expect(scrubBreadcrumb({ category: "navigation", data: { from: "/wallet", to: "/wallet/keys/unlock" } })).toBeNull();
    expect(stripQuery("/a?b#c")).toBe("/a");
  });
});
