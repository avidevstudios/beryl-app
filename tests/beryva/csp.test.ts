import { afterEach, describe, expect, it, vi } from "vitest";
import { allowedOrigins, WALLETCONNECT_CONNECT_ORIGINS, WALLETCONNECT_FONT_ORIGINS } from "@/lib/security/allowed-origins";
import { buildCsp, isKeyPagePath, PERMISSIONS_POLICY } from "@/lib/security/headers";

// Phase I-3: WalletConnect's origins are allowed only when a project ID is set, and nothing broader.

afterEach(() => vi.unstubAllEnvs());

const directive = (csp: string, name: string) =>
  csp
    .split(";")
    .map((d) => d.trim().split(/\s+/))
    .find(([n]) => n === name)
    ?.slice(1);

describe("CSP for Beryva", () => {
  it("without a WalletConnect project ID: no WalletConnect origin at all", () => {
    vi.stubEnv("NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID", "");
    const origins = allowedOrigins("");
    expect(origins.connect).toEqual(["https://api.cloudinary.com"]);
    expect(origins.font).toEqual([]);
    const csp = buildCsp({ nonce: "n", isDev: false });
    expect(directive(csp, "font-src")).toEqual(["'self'"]);
    expect(csp).not.toContain("walletconnect");
  });

  it("with one: exactly the relay, the QR window's API, its events and its font", () => {
    vi.stubEnv("NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID", "abc123");
    const csp = buildCsp({ nonce: "n", isDev: false });
    expect(directive(csp, "connect-src")).toEqual(["'self'", "https://api.cloudinary.com", ...WALLETCONNECT_CONNECT_ORIGINS]);
    expect(directive(csp, "font-src")).toEqual(["'self'", ...WALLETCONNECT_FONT_ORIGINS]);
    expect(WALLETCONNECT_CONNECT_ORIGINS).toEqual(["wss://relay.walletconnect.org", "https://api.web3modal.org", "https://pulse.walletconnect.org"]);
    expect(directive(csp, "frame-src")).toEqual(["'none'"]);
    expect(directive(csp, "script-src")).not.toContain("'unsafe-inline'");
    for (const origin of [...WALLETCONNECT_CONNECT_ORIGINS, ...WALLETCONNECT_FONT_ORIGINS]) {
      expect(origin).toMatch(/^(https|wss):\/\/[a-z0-9.-]+$/); // a single host, no path, no wildcard
    }
  });

  it("the browser never gets an RPC URL: no Sepolia RPC origin in the CSP", () => {
    vi.stubEnv("BERYVA_SEPOLIA_RPC_URL", "https://eth-sepolia.example/v2/key");
    expect(buildCsp({ nonce: "n", isDev: false })).not.toContain("sepolia");
  });

  it("Phase I-4: passkeys are allowed for this origin only, nothing else changed", () => {
    expect(PERMISSIONS_POLICY).toContain("publickey-credentials-get=(self)");
    expect(PERMISSIONS_POLICY).toContain("publickey-credentials-create=(self)");
    expect(PERMISSIONS_POLICY).not.toContain("publickey-credentials-get=()");
    expect(PERMISSIONS_POLICY).toContain("payment=()");
  });
});

describe("Phase I-4: key pages", () => {
  it("only /wallet/keys/… are key pages", () => {
    expect(isKeyPagePath("/wallet/keys/unlock")).toBe(true);
    expect(isKeyPagePath("/wallet/keys")).toBe(true);
    expect(isKeyPagePath("/wallet")).toBe(false);
    expect(isKeyPagePath("/wallet/keysmith")).toBe(false);
    expect(isKeyPagePath("/wallet/security")).toBe(false);
  });

  it("production: no outside origin at all, own workers only, Trusted Types enforced", () => {
    vi.stubEnv("NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID", "abc123");
    const csp = buildCsp({ nonce: "n", isDev: false, supabaseUrl: "https://proj.supabase.co", keyPage: true });
    expect(directive(csp, "connect-src")).toEqual(["'self'"]);
    expect(directive(csp, "img-src")).toEqual(["'self'"]);
    expect(directive(csp, "worker-src")).toEqual(["'self'"]);
    expect(directive(csp, "frame-src")).toEqual(["'none'"]);
    expect(directive(csp, "script-src")).toEqual(["'self'", "'nonce-n'", "'strict-dynamic'"]);
    expect(directive(csp, "require-trusted-types-for")).toEqual(["'script'"]);
    expect(directive(csp, "trusted-types")).toEqual(["nextjs", "nextjs#bundler", "default"]);
    expect(csp).not.toMatch(/supabase|cloudinary|walletconnect|web3modal|reown/);
    expect(csp).not.toContain("unsafe-eval");
  });

  it("development keeps eval for React Refresh and skips Trusted Types", () => {
    const csp = buildCsp({ nonce: "n", isDev: true, keyPage: true });
    expect(directive(csp, "script-src")).toContain("'unsafe-eval'");
    expect(csp).not.toContain("trusted-types");
  });
});
