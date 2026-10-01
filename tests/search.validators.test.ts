import { describe, it, expect } from "vitest";
import { phoneSearchSchema, usernameSearchSchema } from "@/validators/search";
import { classifySearchQuery } from "@/lib/search-query";

describe("Phase 8 — search input normalization", () => {
  it("phone search normalizes separators to E.164", () => {
    const parsed = phoneSearchSchema.safeParse({ phoneNumber: "+1 (555) 123-4567" });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.phoneNumber).toBe("+15551234567");
    expect(phoneSearchSchema.safeParse({ phoneNumber: "5551234567" }).success).toBe(false);
  });

  it("username search accepts one leading @", () => {
    const parsed = usernameSearchSchema.safeParse({ username: "@John" });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.username).toBe("john");
    expect(usernameSearchSchema.safeParse({ username: "@@john" }).success).toBe(false);
  });

  it("the client classifier routes formatted phones and @usernames the same way", () => {
    expect(classifySearchQuery("+1 (555) 123-4567")).toBe("phone");
    expect(classifySearchQuery("@sarah.daily")).toBe("username");
    expect(classifySearchQuery("@ab")).toBe("invalid");
  });
});
