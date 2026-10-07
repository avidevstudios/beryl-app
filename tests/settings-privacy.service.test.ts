import { describe, it, expect, vi, beforeEach } from "vitest";
import { Types } from "mongoose";

vi.mock("@/server/lib/session", () => ({ getCurrentUserId: vi.fn() }));

import { User } from "@/models/User";
import { Chat } from "@/models/Chat";
import { Follow } from "@/models/Relationship";
import { getCurrentUserId } from "@/server/lib/session";
import { syncFriendship, canMessage, canCall, canDiscoverByPhone } from "@/server/services/relationship.service";
import { getPersonalProfileView } from "@/server/services/profile.service";
import { createStatus } from "@/server/services/status.service";
import { SETTINGS_RATE_LIMIT } from "@/server/services/settings.service";
import { updatePersonalProfileSchema, updateChannelProfileSchema } from "@/validators/profile";
import * as profileRoute from "@/app/api/profile/route";
import { startAtFreshRateLimitWindow, seedRateLimit } from "./helpers/rate-limit-window";

/**
 * Phase 14 — every privacy setting shown in Settings → Privacy is enforced
 * by the server, and none is looser by default than before.
 */

async function makeUser(privacy: Record<string, unknown> = {}) {
  const id = new Types.ObjectId();
  await User.create({
    _id: id,
    email: `${id}@test.dev`,
    username: `u_${id.toString().slice(-6)}`,
    name: "User",
    phoneNumber: `+1555${id.toString().slice(-7)}`,
    isOnline: true,
    lastSeenAt: new Date(),
    ...(Object.keys(privacy).length ? { privacy } : {}),
  });
  return id;
}

async function friends(a: Types.ObjectId, b: Types.ObjectId) {
  await Follow.create({ followerId: a, followingId: b });
  await Follow.create({ followerId: b, followingId: a });
  await syncFriendship(a, b);
}

const setPrivacy = (id: Types.ObjectId, privacy: Record<string, string>) =>
  User.updateOne({ _id: id }, { $set: Object.fromEntries(Object.entries(privacy).map(([k, v]) => [`privacy.${k}`, v])) });

function patch(body: unknown) {
  return profileRoute.PATCH(new Request("http://localhost/api/profile", { method: "PATCH", body: JSON.stringify(body) }) as never);
}

beforeEach(() => vi.mocked(getCurrentUserId).mockReset());

describe("defaults are unchanged", () => {
  it("a new account: messages and calls from friends, last seen for friends/chats, status to friends, findable by phone", async () => {
    const me = await makeUser();
    const user = await User.findById(me).lean();
    expect(user?.privacy).toEqual({
      findByPhone: "everyone",
      findByUsername: "everyone",
      whoCanMessage: "friends",
      whoCanSeeLastSeen: "everyone",
      whoCanSeeStatus: "friends",
    });
  });
});

describe("who can message and call me", () => {
  it("friends (default): a stranger can't, a friend can — calls follow the same rule", async () => {
    const me = await makeUser();
    const stranger = await makeUser();
    const friend = await makeUser();
    await friends(me, friend);
    expect((await canMessage(stranger, me)).allowed).toBe(false);
    expect((await canCall(stranger, me)).allowed).toBe(false);
    expect((await canMessage(friend, me)).allowed).toBe(true);
    expect((await canCall(friend, me)).allowed).toBe(true);
  });

  it("friends and existing chats: someone you already chat with can, a stranger can't", async () => {
    const me = await makeUser({ whoCanMessage: "contacts" });
    const chatted = await makeUser();
    const stranger = await makeUser();
    await Chat.create({ participantIds: [me, chatted] });
    expect((await canMessage(chatted, me)).allowed).toBe(true);
    expect((await canMessage(stranger, me)).allowed).toBe(false);
  });

  it("everyone: a stranger can; changing it back to friends takes effect at once", async () => {
    const me = await makeUser({ whoCanMessage: "everyone" });
    const stranger = await makeUser();
    expect((await canMessage(stranger, me)).allowed).toBe(true);
    await setPrivacy(me, { whoCanMessage: "friends" });
    expect((await canCall(stranger, me)).allowed).toBe(false);
  });
});

describe("who can see when I'm online and last seen", () => {
  it("friends and chats by default; nobody hides it even from friends; strangers never see it", async () => {
    const me = await makeUser();
    const friend = await makeUser();
    const stranger = await makeUser();
    await friends(me, friend);

    const seen = await getPersonalProfileView(friend, me);
    expect(seen.ok && seen.profile.lastSeenAt).toBeTruthy();
    const strangerView = await getPersonalProfileView(stranger, me);
    expect(strangerView.ok && strangerView.profile.lastSeenAt).toBeNull();

    await setPrivacy(me, { whoCanSeeLastSeen: "nobody" });
    const hidden = await getPersonalProfileView(friend, me);
    expect(hidden.ok && hidden.profile).toMatchObject({ isOnline: null, lastSeenAt: null });
  });
});

describe("default audience for my status", () => {
  it("friends by default, followers when set to everyone", async () => {
    const me = await makeUser();
    const first = await createStatus(me, { type: "text", text: "hi" });
    expect(first.ok && first.status.audience).toBe("friends");
    await setPrivacy(me, { whoCanSeeStatus: "everyone" });
    const second = await createStatus(me, { type: "text", text: "hi again" });
    expect(second.ok && second.status.audience).toBe("followers");
  });
});

describe("who can find me by phone", () => {
  it("everyone (default), friends and chats, or nobody", async () => {
    const me = await makeUser();
    const stranger = await makeUser();
    const chatted = await makeUser();
    await Chat.create({ participantIds: [me, chatted] });
    expect((await canDiscoverByPhone(stranger, me)).allowed).toBe(true);

    await setPrivacy(me, { findByPhone: "contacts" });
    expect((await canDiscoverByPhone(stranger, me)).allowed).toBe(false);
    expect((await canDiscoverByPhone(chatted, me)).allowed).toBe(true);

    await setPrivacy(me, { findByPhone: "nobody" });
    expect((await canDiscoverByPhone(chatted, me)).allowed).toBe(false);
  });
});

describe("what can be changed", () => {
  it("only enforced settings; findByUsername, photo URLs and unknown keys are rejected", () => {
    expect(updatePersonalProfileSchema.safeParse({ privacy: { whoCanMessage: "everyone", findByPhone: "nobody" } }).success).toBe(true);
    expect(updatePersonalProfileSchema.safeParse({ privacy: { findByUsername: "nobody" } }).success).toBe(false);
    expect(updatePersonalProfileSchema.safeParse({ privacy: { whoCanSeeStatus: "custom" } }).success).toBe(false);
    expect(updatePersonalProfileSchema.safeParse({ privacy: { whoCanMessage: "nobody" } }).success).toBe(false);
    expect(updatePersonalProfileSchema.safeParse({ avatarUrl: "https://evil.example/x.jpg" }).success).toBe(false);
    expect(updatePersonalProfileSchema.safeParse({ isAdmin: true }).success).toBe(false);
    expect(updateChannelProfileSchema.safeParse({ coverUrl: "https://evil.example/x.jpg" }).success).toBe(false);
    expect(updatePersonalProfileSchema.safeParse({ name: "   " }).success).toBe(false);
  });

  it("PATCH /api/profile changes only the signed-in user's own settings", async () => {
    const me = await makeUser();
    const other = await makeUser();
    vi.mocked(getCurrentUserId).mockResolvedValue(me.toString());
    const res = await patch({ name: "New me", privacy: { whoCanMessage: "everyone" } });
    expect(res.status).toBe(200);
    expect((await User.findById(me).lean())?.privacy.whoCanMessage).toBe("everyone");
    expect((await User.findById(other).lean())?.privacy.whoCanMessage).toBe("friends");

    expect((await patch({ avatarUrl: "https://evil.example/x.jpg" })).status).toBe(400);
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await patch({ name: "x" })).status).toBe(401);
  });

  it("changes are rate limited", async () => {
    startAtFreshRateLimitWindow(SETTINGS_RATE_LIMIT.windowSeconds);
    const me = await makeUser();
    vi.mocked(getCurrentUserId).mockResolvedValue(me.toString());
    await seedRateLimit(`settings:${me}`, SETTINGS_RATE_LIMIT.windowSeconds, SETTINGS_RATE_LIMIT.limit - 1);
    expect((await patch({ bio: "last allowed" })).status).toBe(200);
    expect((await patch({ bio: "one too many" })).status).toBe(429);
    expect((await User.findById(me).lean())?.bio).toBe("last allowed");
  });
});
