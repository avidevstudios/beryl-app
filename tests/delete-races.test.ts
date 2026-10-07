import { describe, it, expect, vi, beforeEach } from "vitest";
import { Types } from "mongoose";

vi.mock("@/server/services/media/cloudinary", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/media/cloudinary")>();
  return { ...actual, fetchResource: vi.fn(), destroyResource: vi.fn().mockResolvedValue(undefined) };
});

import { User } from "@/models/User";
import { Status, StatusView } from "@/models/Status";
import { Group, GroupMember } from "@/models/Group";
import { createGroup, promoteToAdmin, removeGroupMember, leaveGroup } from "@/server/services/group.service";
import { deleteStatus } from "@/server/services/status.service";
import { destroyResource } from "@/server/services/media/cloudinary";

/**
 * Simultaneous requests for the same delete: exactly one does the work, and
 * nothing that's counted (members, views) changes twice.
 */

async function makeUser() {
  const id = new Types.ObjectId();
  await User.create({ _id: id, email: `${id}@test.dev`, username: `u_${id.toString().slice(-6)}`, name: "U", phoneNumber: `+1555${id.toString().slice(-7)}` });
  return id;
}

beforeEach(() => {
  vi.mocked(destroyResource).mockClear();
});

describe("deleteStatus", () => {
  it("a double delete: one succeeds, the cleanup runs once", async () => {
    const me = await makeUser();
    const viewer = await makeUser();
    const status = await Status.create({
      authorId: me,
      type: "image",
      media: { url: "https://res.cloudinary.com/x/image/upload/a.jpg", publicId: `beryl/status/${me}/a`, resourceType: "image" },
      privacy: "friends",
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    await StatusView.create({ statusId: status._id, viewerId: viewer });

    const results = await Promise.all([deleteStatus(status._id.toString(), me), deleteStatus(status._id.toString(), me)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, reason: "not_found" });
    expect(destroyResource).toHaveBeenCalledTimes(1);
    expect(await Status.countDocuments({})).toBe(0);
    expect(await StatusView.countDocuments({})).toBe(0);
  });

  it("someone else's status is not_found, even when they try at the same time as the owner", async () => {
    const me = await makeUser();
    const other = await makeUser();
    const status = await Status.create({ authorId: me, type: "text", text: "hi", privacy: "friends", expiresAt: new Date(Date.now() + 3_600_000) });
    const [theirs, mine] = await Promise.all([deleteStatus(status._id.toString(), other), deleteStatus(status._id.toString(), me)]);
    expect(theirs).toEqual({ ok: false, reason: "not_found" });
    expect(mine).toEqual({ ok: true });
  });
});

describe("group membership", () => {
  it("two admins removing the same member at once change memberCount once", async () => {
    const [owner, admin, target, other] = await Promise.all([makeUser(), makeUser(), makeUser(), makeUser()]);
    const created = await createGroup(owner, { name: "G", memberIds: [admin, target, other] });
    if (!created.ok) throw new Error("setup failed");
    await promoteToAdmin(created.groupId, owner, admin);

    const results = await Promise.all([
      removeGroupMember(created.groupId, owner, target),
      removeGroupMember(created.groupId, admin, target),
    ]);
    expect(results.filter((r) => r.allowed)).toHaveLength(1);
    expect((await Group.findById(created.groupId).lean())?.memberCount).toBe(3);
    expect(await GroupMember.countDocuments({ groupId: new Types.ObjectId(created.groupId) })).toBe(3);
  });

  it("leaving twice at once changes memberCount once", async () => {
    const [owner, a, b] = await Promise.all([makeUser(), makeUser(), makeUser()]);
    const created = await createGroup(owner, { name: "G", memberIds: [a, b] });
    if (!created.ok) throw new Error("setup failed");

    const results = await Promise.all([leaveGroup(created.groupId, a), leaveGroup(created.groupId, a)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, reason: "not_member" });
    expect((await Group.findById(created.groupId).lean())?.memberCount).toBe(2);
  });
});
