import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Phase S-1: middleware.ts per brand. The brand is read when the module loads,
// so each test loads it fresh with the environment it needs.

async function middlewareFor(env: Record<string, string>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return (await import("@/middleware")).middleware;
}

const req = (path: string) => new NextRequest(new URL(path, "https://app.example"));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("BitKorra middleware", () => {
  const env = { NEXT_PUBLIC_APP_BRAND: "bitkorra", NEXT_PUBLIC_BERYL_URL: "https://beryl.example", NEXT_PUBLIC_BITKORRA_URL: "https://bitkorra.example" };

  it("sends a Beryl page to Beryl, with its path and query", async () => {
    const res = (await middlewareFor(env))(req("/chat/abc?x=1"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://beryl.example/chat/abc?x=1");
  });

  it("answers a social API with a JSON 404, still with the security headers", async () => {
    const res = (await middlewareFor(env))(req("/api/chats"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { message: "Not found.", code: "not_found" } });
    expect(res.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
  });

  it("lets its own pages through, with passkeys allowed and no camera", async () => {
    const res = (await middlewareFor(env))(req("/wallet"));
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    const policy = res.headers.get("Permissions-Policy")!;
    expect(policy).toContain("publickey-credentials-get=(self)");
    expect(policy).toContain("camera=()");
  });

  it("without Beryl's URL, a Beryl page is simply not found here", async () => {
    const res = (await middlewareFor({ NEXT_PUBLIC_APP_BRAND: "bitkorra" }))(req("/chat"));
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("x-middleware-rewrite")).toContain("/_brand/not-found");
  });
});

describe("Beryl middleware", () => {
  const env = { NEXT_PUBLIC_APP_BRAND: "beryl", NEXT_PUBLIC_BITKORRA_URL: "https://bitkorra.example" };

  it("sends money pages, key pages and the console to BitKorra", async () => {
    const mw = await middlewareFor(env);
    expect(mw(req("/wallet/send?chat=abc")).headers.get("location")).toBe("https://bitkorra.example/wallet/send?chat=abc");
    expect(mw(req("/wallet/keys/unlock")).headers.get("location")).toBe("https://bitkorra.example/wallet/keys/unlock");
    expect(mw(req("/admin")).headers.get("location")).toBe("https://bitkorra.example/admin");
  });

  it("keeps its own Wallet tab and social pages, with camera for calls and no passkeys", async () => {
    const mw = await middlewareFor(env);
    for (const path of ["/wallet", "/chat", "/calls"]) {
      const res = mw(req(path));
      expect(res.headers.get("location"), path).toBeNull();
      expect(res.status, path).toBe(200);
    }
    const policy = mw(req("/calls")).headers.get("Permissions-Policy")!;
    expect(policy).toContain("camera=(self)");
    expect(policy).toContain("publickey-credentials-get=()");
  });

  it("refuses the money APIs that can move money", async () => {
    const res = (await middlewareFor(env))(req("/api/beryva/sends"));
    expect(res.status).toBe(404);
  });
});
