import { afterEach, describe, expect, it, vi } from "vitest";
import { creatorActionHref, parseCreatorAction } from "@/lib/bitkorra-handoff";
import { BRAND, berylHref, bitkorraHref, safeBerylBack } from "@/lib/brand";
import { canonicalName, fullName, nameForRegistration, nameFromRecipient } from "@/lib/beryva/names/rules";
import { NAME_SUFFIX } from "@/lib/beryva/names/config";

// Phase S-1: Beryl hands money steps to BitKorra, and names have one registry with two endings.

afterEach(() => vi.unstubAllEnvs());
const ID = "0123456789abcdef01234567";

describe("links between the two apps", () => {
  it("Beryl links to BitKorra's origin; BitKorra links stay on its own site", () => {
    vi.stubEnv("NEXT_PUBLIC_BITKORRA_URL", "https://bitkorra.example/");
    expect(bitkorraHref("/wallet/send?chat=1", "beryl")).toBe("https://bitkorra.example/wallet/send?chat=1");
    expect(bitkorraHref("/wallet", "bitkorra")).toBe("/wallet");
    vi.stubEnv("NEXT_PUBLIC_BERYL_URL", "https://beryl.example");
    expect(berylHref("/chat", "bitkorra")).toBe("https://beryl.example/chat");
  });

  it("a creator action link carries the action, the target and the way back", () => {
    vi.stubEnv("NEXT_PUBLIC_BITKORRA_URL", "https://bitkorra.example");
    const href = creatorActionHref("unlock", { type: "community_post", id: ID }, "https://beryl.example/channels/c/x/post/1", "beryl");
    const url = new URL(href);
    expect(url.origin).toBe("https://bitkorra.example");
    expect(url.pathname).toBe("/wallet/creator/act");
    expect(parseCreatorAction(url.searchParams)).toEqual({ action: "unlock", target: { type: "community_post", id: ID } });
    expect(url.searchParams.get("back")).toBe("https://beryl.example/channels/c/x/post/1");
  });

  it("refuses broken or odd requests", () => {
    const p = (q: string) => parseCreatorAction(new URLSearchParams(q));
    expect(p(`do=tip&type=profile&id=${ID}`)).not.toBeNull();
    expect(p(`do=unlock&type=profile&id=${ID}`)).toBeNull();
    expect(p(`do=paid&type=profile&id=${ID}`)).toBeNull();
    expect(p(`do=steal&type=channel_post&id=${ID}`)).toBeNull();
    expect(p(`do=tip&type=channel_post&id=not-an-id`)).toBeNull();
    expect(p(`do=tip&type=chat&id=${ID}`)).toBeNull();
  });

  it("only goes back to Beryl's own site (no open redirect)", () => {
    vi.stubEnv("NEXT_PUBLIC_BERYL_URL", "https://beryl.example");
    expect(safeBerylBack("https://beryl.example/channels/v/1")).toBe("https://beryl.example/channels/v/1");
    expect(safeBerylBack("https://evil.example/phish")).toBeNull();
    expect(safeBerylBack("https://beryl.example.evil.example/")).toBeNull();
    expect(safeBerylBack("javascript:alert(1)")).toBeNull();
    expect(safeBerylBack("/chat")).toBeNull();
    vi.stubEnv("NEXT_PUBLIC_BERYL_URL", "");
    expect(safeBerylBack("https://beryl.example/x")).toBeNull();
  });
});

describe("names: one registry, two endings", () => {
  it("both endings are the same on-chain name", () => {
    expect(canonicalName("Ada.korra")).toBe("ada");
    expect(canonicalName("ada.beryl")).toBe("ada");
    expect(nameFromRecipient("ada.korra")).toBe("ada");
    expect(nameFromRecipient("ada.beryl")).toBe("ada");
    expect(nameFromRecipient("ada")).toBeNull();
    expect(nameFromRecipient("ada.eth")).toBeNull();
    expect(nameForRegistration("bitkorra.korra")).toEqual({ name: "bitkorra", problem: null });
  });

  it("this build shows its own ending: .beryl on Beryl, .korra on BitKorra", () => {
    expect(NAME_SUFFIX).toBe(BRAND.key === "bitkorra" ? ".korra" : ".beryl");
    expect(fullName("ada")).toBe(`ada${NAME_SUFFIX}`);
  });
});
