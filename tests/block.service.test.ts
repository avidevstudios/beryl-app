import { describe, it, expect, vi, beforeEach } from "vitest";
import { Types } from "mongoose";

vi.mock("@/server/lib/session", () => ({ getCurrentUserId: vi.fn() }));

import { User } from "@/models/User";
import { ChannelProfile } from "@/models/ChannelProfile";
import { Status } from "@/models/Status";
import { Follow, Block } from "@/models/Relationship";
import { Notification } from "@/models/Misc";
import { getCurrentUserId } from "@/server/lib/session";
import { syncFriendship, canMessage, canCall, canViewStatus } from "@/server/services/relationship.service";
import { getPersonalProfileView, getChannelProfileView } from "@/server/services/profile.service";
import { listChannelVideos } from "@/server/services/channel-video.service";
import { createNotification, listNotifications } from "@/server/services/notification.service";
import { blockUser, unblockUser, listBlockedUsers } from "@/server/services/block.service";
import { SETTINGS_RATE_LIMIT } from "@/server/services/settings.service";
import * as blockRoute from "@/app/api/users/[targetUserId]/block/route";
import * as blockedRoute from "@/app/api/settings/blocked/route";
import { startAtFreshRateLimitWindow, seedRateLimit } from "./helpers/rate-limit-window";

/** Phase 14 — block and unblock, and that a block takes effect everywhere it already did. */

async function makeUser(name = "User") {
  const id = new Types.ObjectId();
  const username = `u_${id.toString().slice(-6)}`;
  await User.create({ _id: id, email: `${id}@test.dev`, username, name, phoneNumber: `+1555${id.toString().slice(-7)}`, hasChannel: true });
  await ChannelProfile.create({ userId: id, username, displayName: name });
  return id;
}

async function friends(a: Types.ObjectId, b: Types.ObjectId) {
  await Follow.create({ followerId: a, followingId: b });
  await Follow.create({ followerId: b, followingId: a });
  await syncFriendship(a, b);
}

const routeParams = (targetUserId: Types.ObjectId | string) => ({ params: Promise.resolve({ targetUserId: targetUserId.toString() }) });

beforeEach(() => vi.mocked(getCurrentUserId).mockReset());

describe("blocking", () => {
  it("cuts off messages, calls, profiles, channels, status and notifications — both ways", async () => {
    const me = await makeUser("Me");
    const them = await makeUser("Them");
    await friends(me, them);
    const status = await Status.create({ authorId: them, type: "text", text: "hi", privacy: "friends", expiresAt: new Date(Date.now() + 3_600_000) });
    expect((await canMessage(me, them)).allowed).toBe(true);

    expect(await blockUser(me, them.toString())).toEqual({ ok: true, blocked: true });

    for (const [a, b] of [
      [me, them],
      [them, me],
    ] as const) {
      expect((await canMessage(a, b)).allowed).toBe(false);
      expect((await canCall(a, b)).allowed).toBe(false);
      expect((await getPersonalProfileView(a, b)).ok).toBe(false);
      expect((await getChannelProfileView(a, { userId: b })).ok).toBe(false);
      expect((await listChannelVideos((await ChannelProfile.findOne({ userId: b }).lean())!.username, a)).ok).toBe(false);
    }
    expect((await canViewStatus(me, status)).allowed).toBe(false);

    await createNotification({ recipientId: me, actorId: them, type: "follow" });
    await createNotification({ recipientId: them, actorId: me, type: "follow" });
    expect(await Notification.countDocuments({})).toBe(0);
  });

  it("unblocking restores everything — nothing was deleted by the block", async () => {
    const me = await makeUser();
    const them = await makeUser();
    await friends(me, them);
    await createNotification({ recipientId: me, actorId: them, type: "follow" });
    expect((await listNotifications(me)).items).toHaveLength(1);

    await blockUser(me, them.toString());
    expect((await listNotifications(me)).items).toHaveLength(0);

    expect(await unblockUser(me, them.toString())).toEqual({ ok: true, blocked: false });
    expect((await canMessage(me, them)).allowed).toBe(true);
    expect((await canMessage(them, me)).allowed).toBe(true);
    expect((await listNotifications(me)).items).toHaveLength(1);
  });

  it("you can only lift your own block, not theirs; blocking twice is one block", async () => {
    const me = await makeUser();
    const them = await makeUser();
    await blockUser(them, me.toString());
    await blockUser(me, them.toString());
    await blockUser(me, them.toString());
    expect(await Block.countDocuments({ blockerId: me })).toBe(1);

    await unblockUser(me, them.toString());
    expect(await Block.exists({ blockerId: them, blockedId: me })).toBeTruthy();
    expect((await canMessage(me, them)).allowed).toBe(false);
  });

  it("refuses yourself and unknown people", async () => {
    const me = await makeUser();
    expect(await blockUser(me, me.toString())).toEqual({ ok: false, reason: "self" });
    expect(await blockUser(me, new Types.ObjectId().toString())).toEqual({ ok: false, reason: "not_found" });
    expect(await blockUser(me, "nope")).toEqual({ ok: false, reason: "not_found" });
  });

  it("lists the people you blocked, newest first — only yours", async () => {
    const me = await makeUser();
    const a = await makeUser("Ann");
    const b = await makeUser("Ben");
    await blockUser(me, a.toString());
    await new Promise((r) => setTimeout(r, 5));
    await blockUser(me, b.toString());
    await blockUser(a, me.toString());
    expect((await listBlockedUsers(me)).map((u) => u.name)).toEqual(["Ben", "Ann"]);
    expect((await listBlockedUsers(b)).map((u) => u.name)).toEqual([]);
  });

  it("is rate limited (shared settings limit)", async () => {
    startAtFreshRateLimitWindow(SETTINGS_RATE_LIMIT.windowSeconds);
    const me = await makeUser();
    const a = await makeUser();
    const b = await makeUser();
    await seedRateLimit(`settings:${me}`, SETTINGS_RATE_LIMIT.windowSeconds, SETTINGS_RATE_LIMIT.limit - 1);
    expect(await blockUser(me, a.toString())).toEqual({ ok: true, blocked: true });
    expect(await blockUser(me, b.toString())).toMatchObject({ ok: false, reason: "rate_limited" });
  });
});

describe("routes", () => {
  it("block, list and unblock as the signed-in user", async () => {
    const me = await makeUser();
    const them = await makeUser("Them");
    vi.mocked(getCurrentUserId).mockResolvedValue(me.toString());

    const blocked = await blockRoute.POST(new Request("http://localhost", { method: "POST" }), routeParams(them));
    expect(await blocked.json()).toEqual({ isBlocked: true });
    expect((await (await blockedRoute.GET()).json()).users.map((u: { name: string }) => u.name)).toEqual(["Them"]);

    expect((await blockRoute.POST(new Request("http://localhost", { method: "POST" }), routeParams(me))).status).toBe(400);
    const unblocked = await blockRoute.DELETE(new Request("http://localhost", { method: "DELETE" }), routeParams(them));
    expect(await unblocked.json()).toEqual({ isBlocked: false });
    expect(await Block.countDocuments({})).toBe(0);

    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await blockedRoute.GET()).status).toBe(401);
    expect((await blockRoute.POST(new Request("http://localhost", { method: "POST" }), routeParams(them))).status).toBe(401);
  });
});
