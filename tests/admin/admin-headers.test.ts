import { describe, it, expect } from "vitest";
import { isAdminPath, isKeyPagePath, securityHeaders } from "@/lib/security/headers";

// Phase A-1: the admin console gets its own strict policy, noindex and no caching.

describe("admin console headers", () => {
  it("covers the console's pages and API, nothing else", () => {
    for (const p of ["/admin", "/admin/users/abc", "/api/admin", "/api/admin/door"]) expect(isAdminPath(p)).toBe(true);
    for (const p of ["/administrator", "/api/administer", "/wallet", "/api/beryva/naira"]) expect(isAdminPath(p)).toBe(false);
    expect(isKeyPagePath("/admin")).toBe(false);
  });

  it("no third-party scripts, nothing fetched from outside, no frames, Trusted Types; noindex and no-store", () => {
    const h = securityHeaders({ nonce: "abc", isDev: false, supabaseUrl: "https://proj.supabase.co", adminPage: true });
    const csp = h["Content-Security-Policy"]!;
    const directive = (name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";
    expect(directive("script-src")).toBe("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(directive("connect-src")).toBe("connect-src 'self'");
    expect(directive("img-src")).toBe("img-src 'self' https://res.cloudinary.com");
    expect(directive("frame-src")).toBe("frame-src 'none'");
    expect(directive("frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(csp).not.toContain("supabase");
    expect(csp).toContain("require-trusted-types-for 'script'");
    expect(h["X-Robots-Tag"]).toBe("noindex, nofollow, noarchive");
    expect(h["Cache-Control"]).toBe("private, no-store");
    expect(h["Referrer-Policy"]).toBe("no-referrer");
    // The rest of Beryl is unchanged.
    expect(securityHeaders({ nonce: "abc", isDev: false })["X-Robots-Tag"]).toBeUndefined();
  });
});
