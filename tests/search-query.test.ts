import { describe, it, expect } from "vitest";
import { classifySearchQuery } from "@/lib/search-query";

describe("classifySearchQuery", () => {
  it("classifies a well-formed international phone number as phone", () => {
    expect(classifySearchQuery("+15551234567")).toBe("phone");
    expect(classifySearchQuery("+442071234567")).toBe("phone");
  });

  it("rejects a phone-like string missing the leading +", () => {
    expect(classifySearchQuery("15551234567")).toBe("invalid");
  });

  it("rejects a + followed by too few or too many digits", () => {
    expect(classifySearchQuery("+123")).toBe("invalid");
    expect(classifySearchQuery("+1234567890123456")).toBe("invalid");
  });

  it("classifies a valid username as username", () => {
    expect(classifySearchQuery("sarah.daily")).toBe("username");
    expect(classifySearchQuery("john_doe123")).toBe("username");
  });

  it("rejects a username shorter than 3 characters", () => {
    expect(classifySearchQuery("ab")).toBe("invalid");
  });

  it("rejects a username with disallowed characters", () => {
    expect(classifySearchQuery("sarah daily")).toBe("invalid");
    expect(classifySearchQuery("sarah@daily")).toBe("invalid");
  });

  it("treats empty or whitespace-only input as invalid", () => {
    expect(classifySearchQuery("")).toBe("invalid");
    expect(classifySearchQuery("   ")).toBe("invalid");
  });

  it("treats a bare run of digits (no leading +) as invalid, not a username", () => {
    // Favors the more common intent: an incomplete phone number, not an
    // all-digit username (legal but rare).
    expect(classifySearchQuery("5551234")).toBe("invalid");
  });
});
