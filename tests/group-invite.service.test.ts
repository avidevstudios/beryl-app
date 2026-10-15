import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { Types } from "mongoose";
import { NextRequest } from "next/server";
import { User } from "@/models/User";
import { Group, GroupMember, GroupInvite, GroupJoinRequest, MAX_GROUP_MEMBERS } from "@/models/Group";
import { Notification } from "@/models/Misc";
import { Block } from "@/models/Relationship";
import {
  createGroup,
  addGroupMembers,
  removeGroupMember,
  updateGroupInfo,
  deleteGroup,
  demoteAdmin,
  promoteToAdmin,
} from "@/server/services/group.service";
import {
  createInviteLink,
  revokeInviteLink,
  getInviteStatus,
  getInvitePreview,
  joinGroupByLink,
  listJoinRequests,
  approveJoinRequest,
  declineJoinRequest,
  cancelJoinRequest,
  hashInviteToken,
  INVITE_CREATE_RATE_LIMIT,
  JOIN_RATE_LIMIT,
} from "@/server/services/group-invite.service";
import { listNotifications } from "@/server/services/notification.service";
import { getCapturedRealtimeEvents, clearCapturedRealtimeEvents } from "@/server/services/realtime/realtime-provider";
import { getCurrentUserId } from "@/server/lib/session";
import { POST as joinRoute } from "@/app/api/invites/[token]/join/route";
import { GET as previewRoute } from "@/app/api/invites/[token]/route";
import { safeNextPath } from "@/lib/safe-next";
import { startAtFreshRateLimitWindow } from "./helpers/rate-limit-window";

vi.mock("@/server/lib/session", () => ({ getCurrentUserId: vi.fn() }));

async function makeUser(name = "Test User") {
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

async function makeGroup(creator: Types.ObjectId, members: Types.ObjectId[] = []) {
  const created = await createGroup(creator, { name: "Travel Buddies", memberIds: members });
  if (!created.ok) throw new Error("group setup failed");
  return created.groupId;
}

async function makeLink(groupId: string, by: Types.ObjectId, opts: Partial<{ expiresIn: "1d" | "7d" | "never"; maxUses: number | null }> = {}) {
  const result = await createInviteLink(groupId, by, { expiresIn: opts.expiresIn ?? "7d", maxUses: opts.maxUses ?? null });
  if (!result.ok) throw new Error(`link setup failed: ${result.reason}`);
  return result.token;
}

async function setApproval(groupId: string, admin: Types.ObjectId, on = true) {
  await updateGroupInfo(groupId, admin, { permissions: { approveNewMembers: on } });
}

const isMember = async (groupId: string, userId: Types.ObjectId) =>
  Boolean(await GroupMember.exists({ groupId: new Types.ObjectId(groupId), userId }));
const types = async (userId: Types.ObjectId) => (await listNotifications(userId)).items.map((n) => n.type);
const BAD_TOKEN = "A".repeat(43);

beforeAll(async () => {
  await Promise.all([GroupJoinRequest.createIndexes(), GroupInvite.createIndexes(), GroupMember.createIndexes()]);
});
beforeEach(() => clearCapturedRealtimeEvents());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("invite links: create, reset, revoke", () => {
  it("stores only a SHA-256 hash of the token, never the token", async () => {
    const owner = await makeUser();
    const groupId = await makeGroup(owner);
    const token = await makeLink(groupId, owner);

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const doc = await GroupInvite.findOne({ groupId: new Types.ObjectId(groupId) }).lean();
    expect(doc?.tokenHash).toBe(hashInviteToken(token));
    expect(doc?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(doc)).not.toContain(token);

    const status = await getInviteStatus(groupId, owner);
    expect(status.ok && status.invite).toMatchObject({ state: "active", useCount: 0, canCreate: true, canManage: true });
    expect(JSON.stringify(status)).not.toContain(token);
  });

  it("one link per group: reset replaces it and the old token stops working", async () => {
    const owner = await makeUser();
    const joiner = await makeUser();
    const groupId = await makeGroup(owner);
    const oldToken = await makeLink(groupId, owner);
    const newToken = await makeLink(groupId, owner, { maxUses: 5 });

    expect(newToken).not.toBe(oldToken);
    expect(await GroupInvite.countDocuments({ groupId: new Types.ObjectId(groupId) })).toBe(1);
    expect(await joinGroupByLink(oldToken, joiner)).toEqual({ ok: false, reason: "invalid_link" });
    expect(await joinGroupByLink(newToken, joiner)).toMatchObject({ ok: true, status: "joined" });
  });

  it("revoke (admins only) stops the link", async () => {
    const owner = await makeUser();
    const member = await makeUser();
    const joiner = await makeUser();
    const groupId = await makeGroup(owner, [member]);
    const token = await makeLink(groupId, owner);

    expect(await revokeInviteLink(groupId, member)).toEqual({ ok: false, reason: "insufficient_role" });
    expect(await revokeInviteLink(groupId, owner)).toEqual({ ok: true });
    expect(await joinGroupByLink(token, joiner)).toEqual({ ok: false, reason: "invalid_link" });
  });

  it("creating follows the add-member policy; resetting an active link is admin-only", async () => {
    const owner = await makeUser();
    const member = await makeUser();
    const outsider = await makeUser();
    const groupId = await makeGroup(owner, [member]);

    expect(await createInviteLink(groupId, outsider, { expiresIn: "7d", maxUses: null })).toEqual({ ok: false, reason: "not_member" });
    // whoCanAddMembers defaults to "all": a member may create the first link…
    await makeLink(groupId, member);
    // …but not replace an active one.
    expect(await createInviteLink(groupId, member, { expiresIn: "7d", maxUses: null })).toEqual({ ok: false, reason: "insufficient_role" });
    const memberStatus = await getInviteStatus(groupId, member);
    expect(memberStatus.ok && memberStatus.invite).toMatchObject({ canCreate: true, canManage: false });

    await updateGroupInfo(groupId, owner, { permissions: { whoCanAddMembers: "admins" } });
    await revokeInviteLink(groupId, owner);
    expect(await createInviteLink(groupId, member, { expiresIn: "7d", maxUses: null })).toEqual({ ok: false, reason: "insufficient_role" });
    expect(await getInviteStatus(groupId, member)).toEqual({ ok: false, reason: "insufficient_role" });
    expect(await getInviteStatus(groupId, outsider)).toEqual({ ok: false, reason: "not_member" });
  });

  it("link creation is rate limited", async () => {
    // Fixed-window limiter: start at the beginning of a window so a slow run can't straddle a boundary.
    startAtFreshRateLimitWindow(INVITE_CREATE_RATE_LIMIT.windowSeconds);
    const owner = await makeUser();
    const groupId = await makeGroup(owner);
    for (let i = 0; i < INVITE_CREATE_RATE_LIMIT.limit; i++) await makeLink(groupId, owner);
    expect(await createInviteLink(groupId, owner, { expiresIn: "7d", maxUses: null })).toMatchObject({ ok: false, reason: "rate_limited" });
  });
});

describe("expiry and max uses", () => {
  it("a 1-day link works until it expires; a never-expiring link has no expiry", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const owner = await makeUser();
    const early = await makeUser();
    const late = await makeUser();
    const groupId = await makeGroup(owner);
    const token = await makeLink(groupId, owner, { expiresIn: "1d" });

    const doc = await GroupInvite.findOne({ groupId: new Types.ObjectId(groupId) }).lean();
    expect(doc!.expiresAt!.getTime() - Date.now()).toBeGreaterThan(23 * 3600_000);
    expect(await joinGroupByLink(token, early)).toMatchObject({ ok: true, status: "joined" });

    vi.setSystemTime(Date.now() + 25 * 3600_000);
    expect(await joinGroupByLink(token, late)).toEqual({ ok: false, reason: "invalid_link" });
    const status = await getInviteStatus(groupId, owner);
    expect(status.ok && status.invite.state).toBe("expired");

    await makeLink(groupId, owner, { expiresIn: "never" });
    expect((await GroupInvite.findOne({ groupId: new Types.ObjectId(groupId) }).lean())?.expiresAt).toBeNull();
  });

  it("max uses: the link stops after N joins", async () => {
    const owner = await makeUser();
    const a = await makeUser();
    const b = await makeUser();
    const groupId = await makeGroup(owner);
    const token = await makeLink(groupId, owner, { maxUses: 1 });

    expect(await joinGroupByLink(token, a)).toMatchObject({ ok: true, status: "joined" });
    expect(await joinGroupByLink(token, b)).toEqual({ ok: false, reason: "invalid_link" });
    const status = await getInviteStatus(groupId, owner);
    expect(status.ok && status.invite).toMatchObject({ state: "used_up", useCount: 1, maxUses: 1 });
  });

  it("concurrent joins can't exceed max uses", async () => {
    const owner = await makeUser();
    const groupId = await makeGroup(owner);
    const token = await makeLink(groupId, owner, { maxUses: 2 });
    const joiners = await Promise.all([makeUser(), makeUser(), makeUser(), makeUser(), makeUser()]);
    const results = await Promise.all(joiners.map((j) => joinGroupByLink(token, j)));
    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect(await GroupMember.countDocuments({ groupId: new Types.ObjectId(groupId) })).toBe(3);
  });
});

describe("joining by link", () => {
  it("joins, bumps the member count and makes the group appear live", async () => {
    const owner = await makeUser();
    const joiner = await makeUser();
    const groupId = await makeGroup(owner);
    const token = await makeLink(groupId, owner);

    expect(await joinGroupByLink(token, joiner)).toEqual({ ok: true, status: "joined", groupId });
    expect(await isMember(groupId, joiner)).toBe(true);
    expect((await Group.findById(groupId).lean())?.memberCount).toBe(2);
    const live = getCapturedRealtimeEvents().find((e) => e.channel === `user:${joiner}` && e.event === "inbox:update");
    expect(live?.payload).toMatchObject({ kind: "group", id: groupId, reason: "added" });
  });

  it("refuses bad, revoked or blocked links with one generic error", async () => {
    const owner = await makeUser();
    const blocked = await makeUser();
    const groupId = await makeGroup(owner);
    const token = await makeLink(groupId, owner);
    await Block.create({ blockerId: owner, blockedId: blocked });

    expect(await joinGroupByLink("not-a-token", blocked)).toEqual({ ok: false, reason: "invalid_link" });
    expect(await joinGroupByLink(BAD_TOKEN, blocked)).toEqual({ ok: false, reason: "invalid_link" });
    // Blocked by the link's creator: same answer, nothing revealed.
    expect(await joinGroupByLink(token, blocked)).toEqual({ ok: false, reason: "invalid_link" });
    expect(await getInvitePreview(token, blocked)).toEqual({ ok: false, reason: "invalid_link" });
  });

  it("refuses when already a member or when the group is full", async () => {
    const owner = await makeUser();
    const member = await makeUser();
    const joiner = await makeUser();
    const groupId = await makeGroup(owner, [member]);
    const token = await makeLink(groupId, owner);

    expect(await joinGroupByLink(token, member)).toEqual({ ok: false, reason: "already_member" });
    await Group.updateOne({ _id: groupId }, { $set: { memberCount: MAX_GROUP_MEMBERS } });
    expect(await joinGroupByLink(token, joiner)).toEqual({ ok: false, reason: "group_full" });
    expect(await isMember(groupId, joiner)).toBe(false);
  });

  it("join attempts are rate limited", async () => {
    // Fixed-window limiter: start at the beginning of a window so a slow run can't straddle a boundary.
    startAtFreshRateLimitWindow(JOIN_RATE_LIMIT.windowSeconds);
    const owner = await makeUser();
    const joiner = await makeUser();
    await makeGroup(owner);
    for (let i = 0; i < JOIN_RATE_LIMIT.limit; i++) await joinGroupByLink(BAD_TOKEN, joiner);
    expect(await joinGroupByLink(BAD_TOKEN, joiner)).toMatchObject({ ok: false, reason: "rate_limited" });
  });

  it("the preview shows only name, photo and member count", async () => {
    const owner = await makeUser();
    const member = await makeUser();
    const viewer = await makeUser();
    const groupId = await makeGroup(owner, [member]);
    const token = await makeLink(groupId, owner);

    const result = await getInvitePreview(token, viewer);
    expect(result).toEqual({
      ok: true,
      preview: { groupId, name: "Travel Buddies", avatarUrl: null, memberCount: 2, approvalRequired: false, viewerStatus: "none" },
    });
    expect(await getInvitePreview(token, member)).toMatchObject({ ok: true, preview: { viewerStatus: "member" } });
  });

  it("a removed member can rejoin by link (there is no ban)", async () => {
    const owner = await makeUser();
    const member = await makeUser();
    const groupId = await makeGroup(owner, [member]);
    await removeGroupMember(groupId, owner, member);
    const token = await makeLink(groupId, owner);
    expect(await joinGroupByLink(token, member)).toMatchObject({ ok: true, status: "joined" });
  });
});

describe("join approvals", () => {
  it("request → admins notified → approve: member, live, requester notified, admin rows cleaned up", async () => {
    const owner = await makeUser("Owner");
    const admin2 = await makeUser("Second Admin");
    const joiner = await makeUser("Joiner");
    const groupId = await makeGroup(owner, [admin2]);
    await promoteToAdmin(groupId, owner, admin2);
    await setApproval(groupId, owner);
    const token = await makeLink(groupId, owner);

    expect(await joinGroupByLink(token, joiner)).toEqual({ ok: true, status: "requested", groupId });
    expect(await isMember(groupId, joiner)).toBe(false);
    expect(await getInvitePreview(token, joiner)).toMatchObject({ ok: true, preview: { viewerStatus: "pending", approvalRequired: true } });
    expect(await types(owner)).toContain("group_join_request");
    expect(await types(admin2)).toContain("group_join_request");
    const [request] = (await listNotifications(owner)).items.filter((n) => n.type === "group_join_request");
    expect(request).toMatchObject({ actor: { name: "Joiner" }, group: { name: "Travel Buddies" }, href: `/groups/${groupId}/info` });

    const listed = await listJoinRequests(groupId, owner);
    expect(listed.ok && listed.requests).toMatchObject([{ userId: joiner.toString(), name: "Joiner", via: "link", invitedBy: null }]);

    clearCapturedRealtimeEvents();
    expect(await approveJoinRequest(groupId, owner, joiner)).toEqual({ ok: true });
    expect(await isMember(groupId, joiner)).toBe(true);
    expect(await GroupJoinRequest.countDocuments({})).toBe(0);
    expect(await Notification.countDocuments({ type: "group_join_request" })).toBe(0);
    expect(await types(joiner)).toEqual(["group_join_approved"]);
    const live = getCapturedRealtimeEvents().find((e) => e.channel === `user:${joiner}` && e.event === "inbox:update");
    expect(live?.payload).toMatchObject({ kind: "group", id: groupId, reason: "added" });
  });

  it("one pending request per user: asking again is a no-op and doesn't use up the link", async () => {
    const owner = await makeUser();
    const joiner = await makeUser();
    const groupId = await makeGroup(owner);
    await setApproval(groupId, owner);
    const token = await makeLink(groupId, owner, { maxUses: 5 });

    expect(await joinGroupByLink(token, joiner)).toMatchObject({ ok: true, status: "requested" });
    expect(await joinGroupByLink(token, joiner)).toMatchObject({ ok: true, status: "requested" });
    expect(await joinGroupByLink(token, joiner)).toMatchObject({ ok: true, status: "requested" });
    expect(await GroupJoinRequest.countDocuments({ userId: joiner })).toBe(1);
    expect((await GroupInvite.findOne({}).lean())?.useCount).toBe(1);
  });

  it("decline is silent and removes the admin notifications", async () => {
    const owner = await makeUser();
    const joiner = await makeUser();
    const groupId = await makeGroup(owner);
    await setApproval(groupId, owner);
    const token = await makeLink(groupId, owner);
    await joinGroupByLink(token, joiner);

    expect(await declineJoinRequest(groupId, owner, joiner)).toEqual({ ok: true });
    expect(await isMember(groupId, joiner)).toBe(false);
    expect(await types(joiner)).toEqual([]);
    expect(await types(owner)).not.toContain("group_join_request");
    expect(await declineJoinRequest(groupId, owner, joiner)).toEqual({ ok: false, reason: "not_found" });
  });

  it("the requester can cancel; the admin notifications go", async () => {
    const owner = await makeUser();
    const joiner = await makeUser();
    const groupId = await makeGroup(owner);
    await setApproval(groupId, owner);
    const token = await makeLink(groupId, owner);
    await joinGroupByLink(token, joiner);

    expect(await cancelJoinRequest(groupId, joiner)).toEqual({ ok: true });
    expect(await GroupJoinRequest.countDocuments({})).toBe(0);
    expect(await types(owner)).not.toContain("group_join_request");
    expect(await cancelJoinRequest(groupId, joiner)).toEqual({ ok: false, reason: "not_found" });
  });

  it("approval re-checks the member cap (the request stays) and blocks", async () => {
    const owner = await makeUser();
    const joiner = await makeUser();
    const other = await makeUser();
    const groupId = await makeGroup(owner);
    await setApproval(groupId, owner);
    const token = await makeLink(groupId, owner);
    await joinGroupByLink(token, joiner);
    await joinGroupByLink(token, other);

    await Group.updateOne({ _id: groupId }, { $set: { memberCount: MAX_GROUP_MEMBERS } });
    expect(await approveJoinRequest(groupId, owner, joiner)).toEqual({ ok: false, reason: "group_full" });
    expect(await GroupJoinRequest.exists({ userId: joiner })).toBeTruthy();

    await Group.updateOne({ _id: groupId }, { $set: { memberCount: 1 } });
    await Block.create({ blockerId: other, blockedId: owner });
    expect(await approveJoinRequest(groupId, owner, other)).toEqual({ ok: false, reason: "blocked" });
    expect(await isMember(groupId, other)).toBe(false);
  });

  it("a non-admin's add becomes a request; an admin's add goes straight in and clears it", async () => {
    const owner = await makeUser("Owner");
    const member = await makeUser("Member");
    const friend = await makeUser("Friend");
    const direct = await makeUser("Direct");
    const groupId = await makeGroup(owner, [member]);
    await setApproval(groupId, owner);

    const byMember = await addGroupMembers(groupId, member, [friend]);
    expect(byMember).toMatchObject({ ok: true, addedMemberIds: [], requestedMemberIds: [friend.toString()] });
    expect(await isMember(groupId, friend)).toBe(false);
    const listed = await listJoinRequests(groupId, owner);
    expect(listed.ok && listed.requests).toMatchObject([{ via: "member_add", invitedBy: { name: "Member" } }]);

    const byAdmin = await addGroupMembers(groupId, owner, [direct, friend]);
    expect(byAdmin).toMatchObject({ ok: true, requestedMemberIds: [] });
    expect(await isMember(groupId, friend)).toBe(true);
    expect(await GroupJoinRequest.countDocuments({})).toBe(0);
    expect(await Notification.countDocuments({ type: "group_join_request" })).toBe(0);
  });

  it("approving a member's add reads as 'added you' from that member", async () => {
    const owner = await makeUser();
    const member = await makeUser("Member");
    const friend = await makeUser();
    const groupId = await makeGroup(owner, [member]);
    await setApproval(groupId, owner);
    await addGroupMembers(groupId, member, [friend]);

    expect(await approveJoinRequest(groupId, owner, friend)).toEqual({ ok: true });
    const items = (await listNotifications(friend)).items;
    expect(items).toMatchObject([{ type: "group_added", actor: { name: "Member" } }]);
  });

  it("only admins can list, approve or decline", async () => {
    const owner = await makeUser();
    const member = await makeUser();
    const joiner = await makeUser();
    const outsider = await makeUser();
    const groupId = await makeGroup(owner, [member]);
    await setApproval(groupId, owner);
    await joinGroupByLink(await makeLink(groupId, owner), joiner);

    expect(await listJoinRequests(groupId, member)).toEqual({ ok: false, reason: "insufficient_role" });
    expect(await approveJoinRequest(groupId, member, joiner)).toEqual({ ok: false, reason: "insufficient_role" });
    expect(await declineJoinRequest(groupId, member, joiner)).toEqual({ ok: false, reason: "insufficient_role" });
    expect(await approveJoinRequest(groupId, outsider, joiner)).toEqual({ ok: false, reason: "not_member" });
    expect(await approveJoinRequest(groupId, joiner, joiner)).toEqual({ ok: false, reason: "not_member" });
    expect(await isMember(groupId, joiner)).toBe(false);
  });

  it("a demoted admin loses the request notifications", async () => {
    const owner = await makeUser();
    const admin2 = await makeUser();
    const joiner = await makeUser();
    const groupId = await makeGroup(owner, [admin2]);
    await promoteToAdmin(groupId, owner, admin2);
    await setApproval(groupId, owner);
    await joinGroupByLink(await makeLink(groupId, owner), joiner);
    expect(await types(admin2)).toContain("group_join_request");

    await demoteAdmin(groupId, owner, admin2);
    expect(await types(admin2)).not.toContain("group_join_request");
    expect(await types(owner)).toContain("group_join_request");
  });

  it("deleting the group removes its link, requests and notifications", async () => {
    const owner = await makeUser();
    const joiner = await makeUser();
    const groupId = await makeGroup(owner);
    await setApproval(groupId, owner);
    await joinGroupByLink(await makeLink(groupId, owner), joiner);

    await deleteGroup(groupId, owner);
    expect(await GroupInvite.countDocuments({})).toBe(0);
    expect(await GroupJoinRequest.countDocuments({})).toBe(0);
    expect(await Notification.countDocuments({ groupId: new Types.ObjectId(groupId) })).toBe(0);
  });
});

describe("routes", () => {
  it("require sign-in, and a malformed token gets the generic 404", async () => {
    const user = await makeUser();
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    const req = new NextRequest("http://localhost/api/invites/x/join", { method: "POST" });
    expect((await joinRoute(req, { params: Promise.resolve({ token: BAD_TOKEN }) })).status).toBe(401);

    vi.mocked(getCurrentUserId).mockResolvedValue(user.toString());
    const res = await joinRoute(req, { params: Promise.resolve({ token: "../../etc" }) });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { message: "This invite link is invalid or has expired.", code: "invalid_link" } });
    const preview = await previewRoute(new NextRequest("http://localhost/api/invites/x"), { params: Promise.resolve({ token: BAD_TOKEN }) });
    expect(preview.status).toBe(404);
  });
});

describe("safeNextPath (sign-in return)", () => {
  it("only allows same-site paths", () => {
    expect(safeNextPath("/join/abc")).toBe("/join/abc");
    expect(safeNextPath("https://evil.example")).toBeNull();
    expect(safeNextPath("//evil.example")).toBeNull();
    expect(safeNextPath("/\\evil.example")).toBeNull();
    expect(safeNextPath(null)).toBeNull();
  });
});
