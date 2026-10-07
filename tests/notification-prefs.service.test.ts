import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { Types } from "mongoose";

vi.mock("@/server/lib/session", () => ({ getCurrentUserId: vi.fn() }));

import { User } from "@/models/User";
import { Notification } from "@/models/Misc";
import { getCurrentUserId } from "@/server/lib/session";
import { createNotification, createNotifications, APP_NOTIFICATION_TYPES, type CreateNotificationInput } from "@/server/services/notification.service";
import { getNotificationPrefs, updateNotificationPrefs } from "@/server/services/settings.service";
import { getCapturedRealtimeEvents, clearCapturedRealtimeEvents } from "@/server/services/realtime/realtime-provider";
import { NOTIFICATION_PREF_FOR_TYPE, NOTIFICATION_PREF_KEYS, DEFAULT_NOTIFICATION_PREFS } from "@/lib/notification-prefs";
import { updateNotificationPrefsSchema } from "@/validators/profile";
import * as prefsRoute from "@/app/api/settings/notifications/route";

/** Phase 14 — a notification type switched off creates no notification and no push; everything is on by default. */

async function makeUser() {
  const id = new Types.ObjectId();
  await User.create({ _id: id, email: `${id}@test.dev`, username: `u_${id.toString().slice(-6)}`, name: "User", phoneNumber: `+1555${id.toString().slice(-7)}` });
  return id;
}

/** A valid input for each type (the source objects don't need to exist for the row to be written). */
function inputFor(type: (typeof APP_NOTIFICATION_TYPES)[number], recipientId: Types.ObjectId, actorId: Types.ObjectId): CreateNotificationInput {
  const base = { recipientId, actorId, type };
  switch (type) {
    case "group_added":
    case "group_admin":
    case "group_join_request":
    case "group_join_approved":
    case "missed_group_call":
      return { ...base, groupId: new Types.ObjectId(), ...(type === "missed_group_call" ? { callId: new Types.ObjectId(), callType: "voice" } : {}) };
    case "message_reaction":
      return { ...base, chatId: new Types.ObjectId(), messageId: new Types.ObjectId(), emoji: "❤️" };
    case "missed_call":
      return { ...base, callId: new Types.ObjectId(), callType: "video" };
    case "video_like":
    case "video_comment":
      return { ...base, videoId: new Types.ObjectId() };
    default:
      return base;
  }
}

const pushesTo = (userId: Types.ObjectId) =>
  getCapturedRealtimeEvents().filter((e) => e.channel === `user:${userId}` && e.event === "notification:new").length;

beforeAll(async () => {
  await Notification.createIndexes();
});
beforeEach(() => {
  clearCapturedRealtimeEvents();
  vi.mocked(getCurrentUserId).mockReset();
});

describe("defaults", () => {
  it("every type is on for existing and new users", async () => {
    const me = await makeUser();
    expect(await getNotificationPrefs(me)).toEqual(DEFAULT_NOTIFICATION_PREFS);
    expect(Object.values(DEFAULT_NOTIFICATION_PREFS).every(Boolean)).toBe(true);
    // Every notification type is governed by exactly one switch.
    expect(Object.keys(NOTIFICATION_PREF_FOR_TYPE).sort()).toEqual([...APP_NOTIFICATION_TYPES].sort());
  });
});

describe("each type honours its switch", () => {
  for (const type of APP_NOTIFICATION_TYPES) {
    const key = NOTIFICATION_PREF_FOR_TYPE[type];
    it(`${type} (${key}): created and pushed when on, nothing when off`, async () => {
      const on = await makeUser();
      const off = await makeUser();
      const actor = await makeUser();
      await updateNotificationPrefs(off, { [key]: false });

      await createNotification(inputFor(type, on, actor));
      await createNotification(inputFor(type, off, actor));

      expect(await Notification.countDocuments({ userId: on, type })).toBe(1);
      expect(pushesTo(on)).toBe(1);
      expect(await Notification.countDocuments({ userId: off })).toBe(0);
      expect(pushesTo(off)).toBe(0);
    });
  }

  it("a fan-out skips only the people who switched it off; other types still reach them", async () => {
    const actor = await makeUser();
    const [a, b, c] = await Promise.all([makeUser(), makeUser(), makeUser()]);
    await updateNotificationPrefs(b, { groups: false });
    const groupId = new Types.ObjectId();
    await createNotifications([a, b, c], { actorId: actor, type: "group_added", groupId });
    expect((await Notification.find({ type: "group_added" }).lean()).map((n) => n.userId.toString()).sort()).toEqual([a, c].map(String).sort());

    await createNotification({ recipientId: b, actorId: actor, type: "follow" });
    expect(await Notification.countDocuments({ userId: b, type: "follow" })).toBe(1);
  });

  it("switching a type back on lets new ones through again", async () => {
    const me = await makeUser();
    const actor = await makeUser();
    await updateNotificationPrefs(me, { reactions: false });
    await createNotification(inputFor("message_reaction", me, actor));
    await updateNotificationPrefs(me, { reactions: true });
    await createNotification(inputFor("message_reaction", me, actor));
    expect(await Notification.countDocuments({ userId: me })).toBe(1);
  });
});

describe("the settings route", () => {
  it("reads and changes only the signed-in user's switches; validates the body", async () => {
    const me = await makeUser();
    const other = await makeUser();
    vi.mocked(getCurrentUserId).mockResolvedValue(me.toString());
    const patch = (body: unknown) =>
      prefsRoute.PATCH(new Request("http://localhost", { method: "PATCH", body: JSON.stringify(body) }) as never);

    const res = await patch({ calls: false, channel: false });
    expect((await res.json()).prefs).toEqual({ ...DEFAULT_NOTIFICATION_PREFS, calls: false, channel: false });
    expect((await (await prefsRoute.GET()).json()).prefs.calls).toBe(false);
    expect(await getNotificationPrefs(other)).toEqual(DEFAULT_NOTIFICATION_PREFS);

    expect((await patch({ calls: "no" })).status).toBe(400);
    expect((await patch({ marketing: false })).status).toBe(400);
    expect(updateNotificationPrefsSchema.safeParse(Object.fromEntries(NOTIFICATION_PREF_KEYS.map((k) => [k, true]))).success).toBe(true);

    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await prefsRoute.GET()).status).toBe(401);
  });
});
