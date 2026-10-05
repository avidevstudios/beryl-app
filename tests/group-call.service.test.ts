import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { Types } from "mongoose";
import { User } from "@/models/User";
import { Call, CallLine, GroupCallLock, Notification } from "@/models/Misc";
import { Follow, Block } from "@/models/Relationship";
import { syncFriendship } from "@/server/services/relationship.service";
import { createGroup, updateGroupInfo, removeGroupMember, leaveGroup, deleteGroup, promoteToAdmin } from "@/server/services/group.service";
import { startCall, listCalls } from "@/server/services/call.service";
import {
  startGroupCall,
  joinGroupCall,
  leaveGroupCall,
  declineGroupCall,
  heartbeatGroupCall,
  relayGroupSignal,
  getGroupIceServers,
  getActiveGroupCall,
  hangUpCall,
  relayAnySignal,
  MAX_GROUP_CALL_PARTICIPANTS,
  GROUP_CALL_RING_MAX_MEMBERS,
} from "@/server/services/group-call.service";
import { CALL_STALE_SECONDS } from "@/server/services/call.service";
import { getInbox } from "@/server/services/inbox.service";
import { listNotifications } from "@/server/services/notification.service";
import { getCapturedRealtimeEvents, clearCapturedRealtimeEvents } from "@/server/services/realtime/realtime-provider";

const offer = { type: "offer" as const, sdp: "v=0" };
let deviceCounter = 0;
const device = () => `device-${(++deviceCounter).toString().padStart(8, "0")}`;

async function makeUser(name = "Member") {
  const id = new Types.ObjectId();
  await User.create({
    _id: id,
    email: `${id}@test.dev`,
    username: `user_${id.toString().slice(-6)}`,
    name,
    phoneNumber: `+1555${id.toString().slice(-7)}`,
  });
  return id;
}

async function group(size: number, names: string[] = []) {
  const users = await Promise.all(Array.from({ length: size }, (_, i) => makeUser(names[i] ?? `Member ${i}`)));
  const [owner, ...rest] = users;
  const created = await createGroup(owner!, { name: "Team", memberIds: rest });
  if (!created.ok) throw new Error("group setup failed");
  return { groupId: created.groupId, users };
}

async function started(groupId: string, by: Types.ObjectId, type: "voice" | "video" = "voice") {
  const result = await startGroupCall(groupId, by, type, device());
  if (!result.ok) throw new Error(`start failed: ${result.reason}`);
  return result.call.callId;
}

async function joined(callId: string, user: Types.ObjectId) {
  const result = await joinGroupCall(callId, user, device());
  if (!result.ok) throw new Error(`join failed: ${result.reason}`);
  return result;
}

const events = (userId: Types.ObjectId, event: string) =>
  getCapturedRealtimeEvents().filter((e) => e.channel === `user:${userId}` && e.event === event);
const lastState = (userId: Types.ObjectId) =>
  (events(userId, "group-call:state").at(-1)?.payload as { call: { participants: { userId: string }[] } | null } | undefined)?.call;
const activeIds = async (callId: string) =>
  ((await Call.findById(callId).lean())?.activeParticipants ?? []).map((p) => p.userId.toString());

beforeAll(async () => {
  await Promise.all([CallLine.createIndexes(), GroupCallLock.createIndexes(), Notification.createIndexes()]);
});
beforeEach(() => clearCapturedRealtimeEvents());
afterEach(() => {
  vi.useRealTimers();
});

describe("starting a group call", () => {
  it("a member who may send messages starts it; non-members can't; one call per group", async () => {
    const { groupId, users } = await group(3);
    const outsider = await makeUser();
    expect(await startGroupCall(groupId, outsider, "voice", device())).toEqual({ ok: false, reason: "not_found" });

    const callId = await started(groupId, users[1]!);
    expect(await activeIds(callId)).toEqual([users[1]!.toString()]);
    expect(await CallLine.exists({ userId: users[1] })).toBeTruthy();
    expect(await startGroupCall(groupId, users[2]!, "voice", device())).toMatchObject({ ok: false, reason: "call_in_progress" });
  });

  it("admins-only groups: only admins can start, any member can join", async () => {
    const { groupId, users } = await group(3);
    const [owner, member, other] = users as [Types.ObjectId, Types.ObjectId, Types.ObjectId];
    await updateGroupInfo(groupId, owner, { permissions: { whoCanSendMessages: "admins" } });
    expect(await startGroupCall(groupId, member, "voice", device())).toEqual({ ok: false, reason: "insufficient_role" });
    await promoteToAdmin(groupId, owner, other);
    const callId = await started(groupId, other);
    expect(await joinGroupCall(callId, member, device())).toMatchObject({ ok: true });
  });

  it("you can't start a group call while on another call", async () => {
    const { groupId, users } = await group(3);
    const friend = await makeUser();
    await Follow.create({ followerId: users[0], followingId: friend });
    await Follow.create({ followerId: friend, followingId: users[0] });
    await syncFriendship(users[0]!, friend);
    await startCall(users[0]!, friend, "voice", device());
    expect(await startGroupCall(groupId, users[0]!, "voice", device())).toEqual({ ok: false, reason: "already_in_call" });
    expect(await GroupCallLock.countDocuments({})).toBe(0);
  });
});

describe("ringing", () => {
  it(`groups of ${GROUP_CALL_RING_MAX_MEMBERS} or fewer ring every other free, unblocked member`, async () => {
    const { groupId, users } = await group(5);
    const [caller, a, busy, blocker, b] = users as Types.ObjectId[];
    // busy: on a 1:1 call already
    const friend = await makeUser();
    await Follow.create({ followerId: busy, followingId: friend });
    await Follow.create({ followerId: friend, followingId: busy });
    await syncFriendship(busy!, friend);
    await startCall(busy!, friend, "voice", device());
    await Block.create({ blockerId: blocker, blockedId: caller });

    const callId = await started(groupId, caller!, "video");
    const rung = (await Call.findById(callId).lean())!.calleeIds.map(String).sort();
    expect(rung).toEqual([a, b].map(String).sort());
    expect(events(a!, "call:incoming")[0]?.payload).toMatchObject({
      call: { callId, status: "ringing", type: "video", group: { groupId, name: "Team" }, direction: "incoming" },
    });
    expect(events(caller!, "call:incoming")).toHaveLength(0);
    expect(events(busy!, "call:incoming")).toHaveLength(0);
    expect(events(blocker!, "call:incoming")).toHaveLength(0);
  });

  it("bigger groups don't ring — but everyone sees the ongoing call", async () => {
    const { groupId, users } = await group(GROUP_CALL_RING_MAX_MEMBERS + 1);
    const callId = await started(groupId, users[0]!);
    expect((await Call.findById(callId).lean())!.calleeIds).toEqual([]);
    expect(getCapturedRealtimeEvents().filter((e) => e.event === "call:incoming")).toHaveLength(0);
    for (const u of users) expect(lastState(u)?.participants).toHaveLength(1);
  });
});

describe("joining and leaving", () => {
  it("members join and leave live; the call ends when the last one leaves", async () => {
    const { groupId, users } = await group(3);
    const [a, b, c] = users as [Types.ObjectId, Types.ObjectId, Types.ObjectId];
    const callId = await started(groupId, a);
    await joined(callId, b);
    expect(lastState(c)?.participants.map((p) => p.userId)).toEqual([a, b].map(String));

    expect(await leaveGroupCall(callId, a)).toEqual({ ok: true });
    expect(await CallLine.exists({ userId: a })).toBeNull();
    expect((await Call.findById(callId).lean())?.status).toBe("accepted");

    expect(await leaveGroupCall(callId, b)).toEqual({ ok: true });
    const ended = await Call.findById(callId).lean();
    expect(ended?.status).toBe("ended");
    expect(ended?.durationSeconds).toBeGreaterThanOrEqual(0);
    expect(await GroupCallLock.countDocuments({})).toBe(0);
    expect(await CallLine.countDocuments({})).toBe(0);
    expect(lastState(c)).toBeNull();
    expect(await getActiveGroupCall(groupId, c)).toEqual({ ok: true, call: null });
    expect(await startGroupCall(groupId, c, "voice", device())).toMatchObject({ ok: true }); // a new call can start
  });

  it(`at most ${MAX_GROUP_CALL_PARTICIPANTS} people`, async () => {
    const { groupId, users } = await group(MAX_GROUP_CALL_PARTICIPANTS + 1);
    const callId = await started(groupId, users[0]!);
    for (const u of users.slice(1, MAX_GROUP_CALL_PARTICIPANTS)) await joined(callId, u);
    expect(await joinGroupCall(callId, users[MAX_GROUP_CALL_PARTICIPANTS]!, device())).toEqual({ ok: false, reason: "call_full" });
    expect(await CallLine.exists({ userId: users[MAX_GROUP_CALL_PARTICIPANTS] })).toBeNull();
  });

  it("two people racing for the last slot: exactly one gets in", async () => {
    const { groupId, users } = await group(MAX_GROUP_CALL_PARTICIPANTS + 1);
    const callId = await started(groupId, users[0]!);
    for (const u of users.slice(1, MAX_GROUP_CALL_PARTICIPANTS - 1)) await joined(callId, u);
    const racers = users.slice(MAX_GROUP_CALL_PARTICIPANTS - 1);
    const results = await Promise.all(racers.map((u) => joinGroupCall(callId, u, device())));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, reason: "call_full" });
    expect(await activeIds(callId)).toHaveLength(MAX_GROUP_CALL_PARTICIPANTS);
    expect(await CallLine.countDocuments({})).toBe(MAX_GROUP_CALL_PARTICIPANTS);
  });

  it("non-members can't join; busy users must end their other call first", async () => {
    const { groupId, users } = await group(3);
    const outsider = await makeUser();
    const callId = await started(groupId, users[0]!);
    expect(await joinGroupCall(callId, outsider, device())).toEqual({ ok: false, reason: "not_found" });

    const friend = await makeUser();
    await Follow.create({ followerId: users[1], followingId: friend });
    await Follow.create({ followerId: friend, followingId: users[1] });
    await syncFriendship(users[1]!, friend);
    await startCall(users[1]!, friend, "voice", device());
    expect(await joinGroupCall(callId, users[1]!, device())).toEqual({ ok: false, reason: "already_in_call" });
  });

  it("the same person in a second tab is refused", async () => {
    const { groupId, users } = await group(2);
    const callId = await started(groupId, users[0]!);
    await joinGroupCall(callId, users[1]!, "device-tab-one-1");
    expect(await joinGroupCall(callId, users[1]!, "device-tab-two-2")).toEqual({ ok: false, reason: "already_in_call" });
    expect(await joinGroupCall(callId, users[1]!, "device-tab-one-1")).toMatchObject({ ok: true }); // a retry from the same tab
  });
});

describe("removed members are dropped at once", () => {
  it("removal, leaving the group, and deleting the group", async () => {
    const { groupId, users } = await group(4);
    const [owner, removed, leaver, stays] = users as [Types.ObjectId, Types.ObjectId, Types.ObjectId, Types.ObjectId];
    const callId = await started(groupId, owner);
    await joined(callId, removed);
    await joined(callId, leaver);
    await joined(callId, stays);

    await removeGroupMember(groupId, owner, removed);
    expect(await activeIds(callId)).not.toContain(removed.toString());
    expect(await CallLine.exists({ userId: removed })).toBeNull();
    expect(lastState(removed)?.participants.map((p) => p.userId)).not.toContain(removed.toString()); // they're told
    expect(await relayGroupSignal(callId, removed, owner.toString(), offer)).toEqual({ ok: false, reason: "not_found" });
    expect(await relayGroupSignal(callId, owner, removed.toString(), offer)).toEqual({ ok: false, reason: "bad_recipient" });

    await leaveGroup(groupId, leaver);
    expect(await activeIds(callId)).not.toContain(leaver.toString());

    await deleteGroup(groupId, owner);
    expect((await Call.findById(callId).lean())?.status).toBe("ended");
    expect(await CallLine.countDocuments({})).toBe(0);
    expect(lastState(stays)).toBeNull();
  });
});

describe("signaling between participants", () => {
  it("relays to the named participant's tab; anyone else is refused", async () => {
    const { groupId, users } = await group(4);
    const [a, b, rungOnly, c] = users as Types.ObjectId[];
    const callId = await started(groupId, a!);
    const joinedB = await joinGroupCall(callId, b!, "device-bbbb-0001");
    expect(joinedB.ok).toBe(true);

    expect(await relayGroupSignal(callId, a!, b!.toString(), offer)).toEqual({ ok: true });
    expect(events(b!, "call:signal")[0]?.payload).toEqual({ callId, from: a!.toString(), toDevice: "device-bbbb-0001", signal: offer });

    expect(await relayGroupSignal(callId, rungOnly!, a!.toString(), offer)).toEqual({ ok: false, reason: "not_found" });
    expect(await relayGroupSignal(callId, a!, c!.toString(), offer)).toEqual({ ok: false, reason: "bad_recipient" });
    expect(await relayGroupSignal(callId, a!, a!.toString(), offer)).toEqual({ ok: false, reason: "bad_recipient" });
    expect(await relayGroupSignal(callId, a!, undefined, offer)).toEqual({ ok: false, reason: "bad_recipient" });
    // The shared entry point the route uses picks the group path.
    expect(await relayAnySignal(callId, b!, offer, a!.toString())).toEqual({ ok: true });
  });

  it("ICE servers only for people in the call right now", async () => {
    const { groupId, users } = await group(3);
    const callId = await started(groupId, users[0]!);
    expect(await getGroupIceServers(callId, users[1]!)).toEqual({ ok: false, reason: "not_active" });
    await joined(callId, users[1]!);
    expect(await getGroupIceServers(callId, users[1]!)).toMatchObject({ ok: true, expiresAt: null });
  });
});

describe("heartbeats and the lazy timeout", () => {
  it("a silent participant is dropped; a call with nobody heart-beating ends", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { groupId, users } = await group(3);
    const [a, b, c] = users as [Types.ObjectId, Types.ObjectId, Types.ObjectId];
    const callId = await started(groupId, a);
    await joined(callId, b);

    vi.setSystemTime(Date.now() + 20_000);
    await heartbeatGroupCall(callId, a);
    vi.setSystemTime(Date.now() + (CALL_STALE_SECONDS - 10) * 1000);
    await heartbeatGroupCall(callId, a); // b has been silent for CALL_STALE_SECONDS + 10 s
    expect(await activeIds(callId)).toEqual([a.toString()]);

    vi.setSystemTime(Date.now() + (CALL_STALE_SECONDS + 1) * 1000); // a goes silent too
    expect(await getActiveGroupCall(groupId, c)).toEqual({ ok: true, call: null });
    expect((await Call.findById(callId).lean())?.status).toBe("ended");
    expect(await CallLine.countDocuments({})).toBe(0);
  });

  it("mute/camera state rides on the heartbeat and is shown to everyone", async () => {
    const { groupId, users } = await group(2);
    const callId = await started(groupId, users[0]!, "video");
    await joined(callId, users[1]!);
    clearCapturedRealtimeEvents();
    await heartbeatGroupCall(callId, users[1]!, { muted: true, cameraOff: true });
    expect(lastState(users[0]!)?.participants.find((p) => p.userId === users[1]!.toString())).toMatchObject({ muted: true, cameraOff: true });
    clearCapturedRealtimeEvents();
    await heartbeatGroupCall(callId, users[1]!, { muted: true, cameraOff: true }); // unchanged: no broadcast
    expect(events(users[0]!, "group-call:state")).toHaveLength(0);
  });
});

describe("missed group calls and history", () => {
  it("rung members who never joined (and didn't decline) get one missed-call notification", async () => {
    const { groupId, users } = await group(4, ["Ann", "Bob", "Cat", "Dan"]);
    const [ann, bob, cat, dan] = users as Types.ObjectId[];
    const callId = await started(groupId, ann!);
    await joined(callId, bob!);
    expect(await declineGroupCall(callId, cat!)).toEqual({ ok: true });
    await leaveGroupCall(callId, bob!);
    await leaveGroupCall(callId, ann!);

    expect((await listNotifications(dan!)).items.filter((n) => n.type !== "group_added")).toMatchObject([
      { type: "missed_group_call", actor: { name: "Ann" }, group: { name: "Team" }, href: "/calls" },
    ]);
    for (const u of [ann, bob, cat]) expect(await Notification.countDocuments({ userId: u, type: "missed_group_call" })).toBe(0);

    // A second missed call in the same group updates the same row.
    const again = await started(groupId, ann!);
    await leaveGroupCall(again, ann!);
    expect(await Notification.countDocuments({ userId: dan, type: "missed_group_call" })).toBe(1);
  });

  it("history: group name, participant count, and each member's outcome", async () => {
    const { groupId, users } = await group(3, ["Ann", "Bob", "Cat"]);
    const [ann, bob, cat] = users as Types.ObjectId[];
    const callId = await started(groupId, ann!, "video");
    await joined(callId, bob!);
    await hangUpCall(callId, bob!); // the shared hang-up route leaves a group call
    await hangUpCall(callId, ann!);

    const [forAnn] = (await listCalls(ann!, { filter: "outgoing" })).items;
    expect(forAnn).toMatchObject({ callId, direction: "outgoing", status: "ended", type: "video", participantCount: 2, group: { groupId, name: "Team" } });
    expect((await listCalls(bob!, { filter: "incoming" })).items).toMatchObject([{ callId, status: "ended" }]);
    expect((await listCalls(cat!, { filter: "missed" })).items).toMatchObject([{ callId, status: "missed", peer: { name: "Ann" } }]);
    expect((await listCalls(bob!, { filter: "missed" })).items).toHaveLength(0);
  });

  it("the chats list shows a call indicator on the group", async () => {
    const { groupId, users } = await group(3);
    const callId = await started(groupId, users[0]!, "video");
    await joined(callId, users[1]!);
    const row = (await getInbox(users[2]!)).items.find((i) => i.id === groupId);
    expect(row?.activeCall).toEqual({ callId, type: "video", participantCount: 2 });
  });
});
