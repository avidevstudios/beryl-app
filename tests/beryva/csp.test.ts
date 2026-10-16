import { afterEach, describe, expect, it, vi } from "vitest";
import { allowedOrigins, WALLETCONNECT_CONNECT_ORIGINS, WALLETCONNECT_FONT_ORIGINS } from "@/lib/security/allowed-origins";
import { buildCsp, PERMISSIONS_POLICY } from "@/lib/security/headers";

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

  it("no Permissions-Policy change was needed (no passkeys in I-3)", () => {
    expect(PERMISSIONS_POLICY).toContain("publickey-credentials-get=()");
  });
});
