import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware, config } from "@/middleware";
import { buildCsp, createNonce, permissionsPolicy, PERMISSIONS_POLICY } from "@/lib/security/headers";
import { allowedOrigins, supabaseOrigins } from "@/lib/security/allowed-origins";

const SUPABASE = "https://abcdefghij.supabase.co";

function run(path: string) {
  return middleware(new NextRequest(`http://localhost:3000${path}`));
}

function directives(csp: string): Map<string, string[]> {
  return new Map(
    csp.split(";").map((d) => {
      const [name, ...values] = d.trim().split(/\s+/);
      return [name!, values];
    })
  );
}

function nonceOf(csp: string): string {
  const match = csp.match(/'nonce-([^']+)'/);
  expect(match).not.toBeNull();
  return match![1]!;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("security headers (production)", () => {
  function prod() {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE);
  }

  it.each(["/chat", "/api/auth/me"])("sets every header on %s", (path) => {
    prod();
    const res = run(path);
    const h = res.headers;
    expect(h.get("X-Content-Type-Options")).toBe("nosniff");
    expect(h.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(h.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
    expect(h.get("Strict-Transport-Security")).toBe("max-age=63072000; includeSubDomains");
    expect(h.get("Permissions-Policy")).toBe(PERMISSIONS_POLICY);
    expect(h.get("X-Powered-By")).toBeNull();

    const csp = directives(h.get("Content-Security-Policy")!);
    expect(csp.get("default-src")).toEqual(["'self'"]);
    expect(csp.get("object-src")).toEqual(["'none'"]);
    expect(csp.get("base-uri")).toEqual(["'self'"]);
    expect(csp.get("form-action")).toEqual(["'self'"]);
    expect(csp.get("frame-ancestors")).toEqual(["'none'"]);
    expect(csp.has("upgrade-insecure-requests")).toBe(true);
    expect(csp.get("script-src")).toEqual(["'self'", `'nonce-${nonceOf(h.get("Content-Security-Policy")!)}'`, "'strict-dynamic'"]);
    expect(csp.get("connect-src")).toEqual(["'self'", "https://api.cloudinary.com", SUPABASE, "wss://abcdefghij.supabase.co"]);
    expect(csp.get("img-src")).toEqual(["'self'", "https://res.cloudinary.com", "blob:"]);
    expect(csp.get("media-src")).toEqual(["'self'", "https://res.cloudinary.com", "blob:"]);
  });

  it("never allows inline or eval scripts, and never uses scheme or * wildcards", () => {
    prod();
    const csp = run("/chat").headers.get("Content-Security-Policy")!;
    const scripts = directives(csp).get("script-src")!;
    expect(scripts).not.toContain("'unsafe-inline'");
    expect(scripts).not.toContain("'unsafe-eval'");
    for (const [, values] of directives(csp)) {
      for (const v of values) {
        expect(v).not.toMatch(/^(https?|wss?):$/);
        expect(v).not.toContain("*");
      }
    }
  });

  it("uses a fresh nonce on every request and forwards it to the page", () => {
    prod();
    const nonces = new Set<string>();
    for (const path of ["/chat", "/chat", "/api/auth/me", "/login"]) {
      const res = run(path);
      const nonce = nonceOf(res.headers.get("Content-Security-Policy")!);
      // NextResponse.next({ request: { headers } }) forwards request headers as x-middleware-request-*.
      expect(res.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
      expect(res.headers.get("x-middleware-request-content-security-policy")).toBe(res.headers.get("Content-Security-Policy"));
      nonces.add(nonce);
    }
    expect(nonces.size).toBe(4);
  });

  it("allows camera and microphone for this origin only, and turns unused features off", () => {
    // Phase S-1: calls are Beryl's; BitKorra turns camera and microphone off (tests/brand-middleware.test.ts).
    const policy = new Map(permissionsPolicy("beryl").split(", ").map((p) => p.split("=") as [string, string]));
    expect(policy.get("camera")).toBe("(self)");
    expect(policy.get("microphone")).toBe("(self)");
    for (const off of ["geolocation", "payment", "usb", "display-capture"]) expect(policy.get(off)).toBe("()");
  });
});

describe("security headers (development)", () => {
  it("adds 'unsafe-eval' for Next dev only, and no HSTS or upgrade-insecure-requests", () => {
    vi.stubEnv("NODE_ENV", "development");
    const res = run("/chat");
    const csp = directives(res.headers.get("Content-Security-Policy")!);
    expect(csp.get("script-src")).toContain("'unsafe-eval'");
    expect(csp.get("script-src")).not.toContain("'unsafe-inline'");
    expect(csp.has("upgrade-insecure-requests")).toBe(false);
    expect(res.headers.get("Strict-Transport-Security")).toBeNull();
  });
});

describe("allowed origins", () => {
  it("derives the Supabase https and wss origins, and nothing when unset or invalid", () => {
    expect(supabaseOrigins(SUPABASE + "/")).toEqual([SUPABASE, "wss://abcdefghij.supabase.co"]);
    expect(supabaseOrigins(undefined)).toEqual([]);
    expect(supabaseOrigins("not a url")).toEqual([]);
    expect(supabaseOrigins("javascript:alert(1)")).toEqual([]);
    expect(allowedOrigins("").connect).toEqual(["https://api.cloudinary.com"]);
  });

  it("nonces are 16 random bytes", () => {
    const nonce = createNonce();
    expect(atob(nonce)).toHaveLength(16);
    expect(createNonce()).not.toBe(nonce);
    expect(buildCsp({ nonce, isDev: false })).toContain(`'nonce-${nonce}'`);
  });

  it("the middleware skips only Next's static files and image optimizer", () => {
    expect(config.matcher).toEqual(["/((?!_next/static|_next/image).*)"]);
  });
});
