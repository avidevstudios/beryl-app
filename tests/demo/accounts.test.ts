import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Types } from "mongoose";
import { User } from "@/models/User";
import { Session, Notification } from "@/models/Misc";
import { Chat } from "@/models/Chat";
import { Message } from "@/models/Message";
import { Group, GroupMember } from "@/models/Group";
import { Status } from "@/models/Status";
import { Community, CommunityMember, CommunityPost } from "@/models/Community";
import { Follow, Friendship } from "@/models/Relationship";
import { ChannelProfile } from "@/models/ChannelProfile";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { BeryvaAccount } from "@/models/beryva/BeryvaAccount";
import { BeryvaUnlock } from "@/models/beryva/BeryvaUnlock";
import { DemoSlot } from "@/models/demo/DemoSlot";
import { DemoHandoff } from "@/models/demo/DemoHandoff";
import { startDemo } from "@/server/demo/account.service";
import { ensureSlotRecords, leaseSlot } from "@/server/demo/pool.service";
import { slotEntropy, slotWallet } from "@/server/demo/keys";
import { deleteDemoAccount, deleteExpiredDemoAccounts } from "@/server/demo/cleanup.service";
import { createHandoff, redeemHandoff } from "@/server/demo/handoff.service";
import { checkGrant, getKeyStatus, lockSession } from "@/server/beryva/lock/lock.service";
import { activeAdmin } from "@/server/admin/auth.service";
import { AdminUser } from "@/models/admin/AdminUser";
import { CAST } from "@/server/demo/cast";
import { actorFromToken, realUser, TEST_DEMO_SEED, visitorUser } from "@/tests/demo/helpers";

// Phase DEMO: "Try the demo": a fresh, filled, signed-in account in one call; the pool; moving between apps; deleting after 24 hours.

const device = (ip = "198.51.100.7") => ({ userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/130", ip });

beforeEach(() => {
  vi.stubEnv("DEMO_WALLET_SEED", TEST_DEMO_SEED);
});
afterEach(() => vi.unstubAllEnvs());

async function readyPool(visitors: number) {
  await ensureSlotRecords([0, ...Array.from({ length: visitors }, (_, i) => i + 1), ...CAST.map((c) => c.slot)]);
  await DemoSlot.updateMany({ kind: "visitor" }, { $set: { ready: true } });
}

describe("the pool's keys", () => {
  it("each slot is its own 12-word wallet, always the same for one seed", () => {
    const a = slotWallet(1);
    expect(slotWallet(1)).toEqual(a);
    expect(slotWallet(2).addresses.evm).not.toBe(a.addresses.evm);
    expect(slotWallet(1, Uint8Array.from(Buffer.from("11".repeat(32), "hex"))).addresses.evm).not.toBe(a.addresses.evm);
    expect(slotEntropy(1)).toHaveLength(16);
    expect(a.addresses.btc.startsWith("tb1")).toBe(true);
  });

  it("refuses to work without a seed", () => {
    vi.stubEnv("DEMO_WALLET_SEED", "");
    expect(() => slotEntropy(1)).toThrow(/DEMO_WALLET_SEED/);
  });
});

describe("Try the demo", () => {
  it("makes a filled demo account with a pool wallet and signs it in, in well under 10 seconds", async () => {
    await readyPool(2);
    const started = Date.now();
    const res = await startDemo(device());
    expect(Date.now() - started).toBeLessThan(10_000);
    if (!res.ok) throw new Error("refused");
    expect(res.hasWallet).toBe(true);

    const user = await User.findById(res.userId).lean();
    expect(user?.email).toBeUndefined();
    expect(user?.demo?.role).toBe("visitor");
    expect(user!.demo!.expiresAt!.getTime() - Date.now()).toBeGreaterThan(23.9 * 3600_000);
    expect(user!.name).toMatch(/\(demo\)$/);

    // The wallet is a pool slot's, lent to this account only.
    const slot = await DemoSlot.findOne({ leasedTo: res.userId }).lean();
    const wallet = await BeryvaWallet.findOne({ userId: res.userId }).lean();
    expect(wallet?.addresses).toEqual(slot?.addresses);
    expect(await BeryvaAccount.exists({ userId: res.userId })).toBeTruthy();

    // Signed in, with no lock to open: the demo grant.
    const actor = await actorFromToken(res.token);
    const status = await getKeyStatus(actor);
    expect(status).toMatchObject({ opened: true, hasWallet: true, unlocked: true });
    expect(status.unlock?.demo).toBe(true);

    // "Lock" does nothing to it.
    await lockSession(actor.userId, actor.sessionId);
    expect(await checkGrant(actor.userId, actor.sessionId)).not.toBeNull();

    // Seeded: friends in the cast, two chats, a group, statuses, a community, notifications.
    const me = res.userId;
    expect(await Follow.countDocuments({ followerId: me })).toBe(CAST.length);
    expect(await Friendship.countDocuments({ $or: [{ userAId: me }, { userBId: me }] })).toBe(CAST.length);
    const chats = await Chat.find({ participantIds: me }).lean();
    expect(chats).toHaveLength(2);
    expect(await Message.countDocuments({ chatId: { $in: chats.map((c) => c._id) } })).toBeGreaterThan(4);
    const membership = await GroupMember.findOne({ userId: me }).lean();
    expect(await Group.exists({ _id: membership?.groupId })).toBeTruthy();
    expect(await Status.countDocuments({ expiresAt: { $gt: new Date() } })).toBeGreaterThanOrEqual(3);
    const community = await Community.findOne({ slug: `demo-${me.toString()}` }).lean();
    expect(community?.ownerId.toString()).toBe(me.toString());
    expect(await CommunityPost.countDocuments({ communityId: community!._id })).toBeGreaterThanOrEqual(4);
    expect(await Notification.countDocuments({ userId: me })).toBe(2);
    // Messages read as earlier today, not "just now".
    const first = await Message.findOne({ chatId: chats[0]!._id }).sort({ createdAt: 1 }).lean();
    expect(Date.now() - first!.createdAt.getTime()).toBeGreaterThan(10 * 60_000);
  });

  it("two visitors at once never share a wallet; with every wallet lent out, the account opens without one", async () => {
    await readyPool(2);
    const [a, b, c] = await Promise.all([startDemo(device("198.51.100.1")), startDemo(device("198.51.100.2")), startDemo(device("198.51.100.3"))]);
    const results = [a, b, c].filter((r) => r.ok) as Extract<Awaited<ReturnType<typeof startDemo>>, { ok: true }>[];
    expect(results).toHaveLength(3);
    expect(results.filter((r) => r.hasWallet)).toHaveLength(2);
    const lent = await DemoSlot.find({ leasedTo: { $ne: null } }).lean();
    expect(new Set(lent.map((s) => s.leasedTo!.toString())).size).toBe(2);
  });

  it("takes a wallet back from a visitor gone for an hour (their account is deleted early)", async () => {
    await readyPool(1);
    const old = await startDemo(device("198.51.100.4"));
    if (!old.ok) throw new Error("refused");
    await User.updateOne({ _id: old.userId }, { $set: { lastSeenAt: new Date(Date.now() - 2 * 3600_000) } });
    const fresh = await visitorUser();
    const slot = await leaseSlot(fresh._id);
    expect(slot?.leasedTo?.toString()).toBe(fresh._id.toString());
    expect(await User.exists({ _id: old.userId })).toBeNull();
  });

  it("is rate-limited per address", async () => {
    const results = [];
    for (let i = 0; i < 6; i++) results.push(await startDemo(device("203.0.113.50")));
    expect(results.slice(0, 5).every((r) => r.ok)).toBe(true);
    expect(results[5]).toMatchObject({ ok: false, reason: "rate_limited" });
  });

  it("is never an admin, whatever the admin table says", async () => {
    const v = await visitorUser();
    await AdminUser.create({ userId: v._id, role: "owner", grantedAt: new Date() });
    expect(await activeAdmin(v._id)).toBeNull();
  });
});

describe("moving a demo account between the apps", () => {
  it("a code signs the same demo account in once, and only once", async () => {
    await readyPool(1);
    const res = await startDemo(device());
    if (!res.ok) throw new Error("refused");
    const code = await createHandoff(res.userId.toString());
    if (!code.ok) throw new Error("no code");
    const first = await redeemHandoff(code.code, device());
    expect(first?.userId.toString()).toBe(res.userId.toString());
    expect(await redeemHandoff(code.code, device())).toBeNull();
    // The new session also gets the demo grant.
    const actor = await actorFromToken(first!.token);
    expect((await checkGrant(actor.userId, actor.sessionId))?.demo).toBe(true);
  });

  it("never makes a code for a real account, and a stale code does nothing", async () => {
    const real = await realUser();
    expect(await createHandoff(real._id.toString())).toMatchObject({ ok: false, reason: "not_demo" });
    const v = await visitorUser();
    const code = await createHandoff(v._id.toString());
    if (!code.ok) throw new Error("no code");
    await DemoHandoff.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await redeemHandoff(code.code, device())).toBeNull();
    expect(await redeemHandoff("not-a-code", device())).toBeNull();
  });

  it("a code for an account that expired meanwhile does nothing", async () => {
    const v = await visitorUser();
    const code = await createHandoff(v._id.toString());
    if (!code.ok) throw new Error("no code");
    await User.updateOne({ _id: v._id }, { $set: { "demo.expiresAt": new Date(Date.now() - 1000) } });
    expect(await redeemHandoff(code.code, device())).toBeNull();
  });
});

describe("deleting demo accounts", () => {
  it("removes everything a visitor had and gives the wallet back; the cast and real accounts stay", async () => {
    await readyPool(1);
    const real = await realUser();
    const res = await startDemo(device());
    if (!res.ok) throw new Error("refused");
    const castFollowersBefore = (await ChannelProfile.find({}).lean()).map((c) => c.followerCount);
    expect(castFollowersBefore.every((n) => n === 1)).toBe(true);

    await User.updateOne({ _id: res.userId }, { $set: { "demo.expiresAt": new Date(Date.now() - 1000) } });
    expect(await deleteExpiredDemoAccounts()).toBe(1);

    const me = res.userId;
    expect(await User.exists({ _id: me })).toBeNull();
    expect(await Session.countDocuments({ userId: me })).toBe(0);
    expect(await Chat.countDocuments({ participantIds: me })).toBe(0);
    expect(await Message.countDocuments({})).toBe(0);
    expect(await Group.countDocuments({})).toBe(0);
    expect(await GroupMember.countDocuments({})).toBe(0);
    expect(await Community.countDocuments({ slug: `demo-${me.toString()}` })).toBe(0);
    expect(await CommunityMember.countDocuments({ userId: me })).toBe(0);
    expect(await Follow.countDocuments({ $or: [{ followerId: me }, { followingId: me }] })).toBe(0);
    expect(await Notification.countDocuments({ userId: me })).toBe(0);
    expect(await BeryvaWallet.countDocuments({ userId: me })).toBe(0);
    expect(await BeryvaUnlock.countDocuments({ userId: me })).toBe(0);
    expect(await DemoSlot.countDocuments({ leasedTo: { $ne: null } })).toBe(0);
    expect((await ChannelProfile.find({}).lean()).every((c) => c.followerCount === 0)).toBe(true);
    // The cast and real accounts are untouched.
    expect(await User.countDocuments({ "demo.role": "cast" })).toBe(CAST.length);
    expect(await User.exists({ _id: real._id })).toBeTruthy();
  });

  it("leaves accounts that still have time, and refuses anything that isn't a demo visitor", async () => {
    const live = await visitorUser();
    const real = await realUser();
    expect(await deleteExpiredDemoAccounts()).toBe(0);
    expect(await User.exists({ _id: live._id })).toBeTruthy();
    expect(await deleteDemoAccount(real._id)).toBe(false);
    expect(await deleteDemoAccount(new Types.ObjectId())).toBe(false);
    expect(await User.exists({ _id: real._id })).toBeTruthy();
  });
});
