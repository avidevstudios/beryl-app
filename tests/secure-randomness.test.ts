import { afterEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { generateCode, requestOtp, verifyOtp } from "@/server/services/otp.service";
import { getLastCapturedEmail } from "@/server/services/email/email-provider";

// I-5 Part 0: sign-in codes came from Math.random, which is not a CSPRNG (its
// state can be recovered from a handful of outputs). They now come from
// node:crypto randomInt.

afterEach(() => vi.restoreAllMocks());

describe("sign-in codes", () => {
  it("never call Math.random", async () => {
    const spy = vi.spyOn(Math, "random");
    for (let i = 0; i < 50; i++) generateCode();
    await requestOtp("csprng@test.dev", "sign_in");
    expect(spy).not.toHaveBeenCalled();
  });

  it("are six digits with leading zeros kept", () => {
    for (let i = 0; i < 500; i++) expect(generateCode()).toMatch(/^\d{6}$/);
  });

  it("don't repeat a predictable sequence when Math.random is pinned", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const codes = new Set(Array.from({ length: 200 }, () => generateCode()));
    // Pinned Math.random would give "500000" every time.
    expect(codes.size).toBeGreaterThan(190);
  });

  it("cover the whole range evenly enough (each leading digit appears)", () => {
    const leading = new Set(Array.from({ length: 2000 }, () => generateCode()[0]));
    expect(leading.size).toBe(10);
  });

  it("still work end to end", async () => {
    await requestOtp("csprng-e2e@test.dev", "sign_in");
    const code = getLastCapturedEmail("csprng-e2e@test.dev")!.text.match(/\b(\d{6})\b/)![1]!;
    expect((await verifyOtp("csprng-e2e@test.dev", code, "sign_in")).ok).toBe(true);
  });
});

describe("call tab id", () => {
  it("uses getRandomValues, not Math.random, when randomUUID is missing (plain http)", async () => {
    vi.resetModules();
    const spy = vi.spyOn(Math, "random");
    const original = crypto.randomUUID;
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      const { callDeviceId } = await import("@/lib/calls/device-id");
      const id = callDeviceId();
      expect(id).toMatch(/^tab-[0-9a-f]{32}$/);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(crypto, "randomUUID", { value: original, configurable: true });
    }
  });
});

// Guard: no Math.random anywhere codes, tokens, ids or keys are made. The two
// remaining uses are UI-only (a heart animation key and an optimistic message
// key that never leaves the browser) and are listed here on purpose.
const ALLOWED = new Set([
  "components/channels/feed/feed-post.tsx",
  "components/chat/chat-window.tsx",
  "components/group/group-chat-window.tsx",
]);
const ROOTS = ["server", "lib", "app", "models", "validators", "services", "hooks", "components", "store", "middleware.ts", "scripts"];

function walk(path: string, out: string[]) {
  const stat = statSync(path);
  if (stat.isDirectory()) {
    for (const name of readdirSync(path)) walk(join(path, name), out);
  } else if (/\.(ts|tsx|js|mjs)$/.test(path)) {
    out.push(path);
  }
}

describe("Math.random guard", () => {
  it("is not used outside the listed UI-only spots", () => {
    const root = process.cwd();
    const files: string[] = [];
    for (const r of ROOTS) {
      try {
        walk(join(root, r), files);
      } catch {
        // a root that doesn't exist is fine
      }
    }
    const offenders = files
      .filter((f) => /Math\.random\s*\(/.test(readFileSync(f, "utf8")))
      .map((f) => relative(root, f).replace(/\\/g, "/"))
      .filter((f) => !ALLOWED.has(f));
    expect(offenders).toEqual([]);
  });
});
