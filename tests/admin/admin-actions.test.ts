import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { jar, makeAdmin, person, sessionFor } from "@/tests/helpers/admin";

vi.mock("next/headers", () => ({ cookies: () => (globalThis as { __adminCookies?: unknown }).__adminCookies }));

import { Types } from "mongoose";
import { mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { User } from "@/models/User";
import { Notification, Report, Session } from "@/models/Misc";
import { ChannelVideo } from "@/models/ChannelVideo";
import { Community, CommunityMember, CommunityPost } from "@/models/Community";
import { Song } from "@/models/Song";
import { AdminAuditLog } from "@/models/admin/AdminAuditLog";
import { DisputeEvidence } from "@/models/admin/Dispute";
import { NairaKyc } from "@/models/beryva/naira/NairaKyc";
import { setNairaProvidersForTests } from "@/server/beryva/naira/providers";
import { kycStatus, kycView, submitAddress } from "@/server/beryva/naira/kyc.service";
import { escalateReports, listReports } from "@/server/services/community-post.service";
import { signInRefusal } from "@/server/services/account-restriction.service";
import { addNote, forceLogout, freezeMoney, getUser, restrictUser } from "@/server/admin/users.service";
import { decideKyc, listKycQueue } from "@/server/admin/kyc.service";
import { decideTakedown, logTakedown, moderate, moderationQueue, parseContentUrl } from "@/server/admin/moderation.service";
import { addEvidence, assignDispute, getDispute, getEvidence, moveDispute, noteDispute, openDispute } from "@/server/admin/disputes.service";
import { setSongStatus } from "@/server/admin/songs.service";
import { csvCell, exportAudit, listAudit } from "@/server/admin/audit-log.service";
import { pauseSwitch } from "@/server/admin/switches.service";
import { nairaUser, sha, useSimulatedNaira } from "@/tests/helpers/naira";

// Phase A-1: what each console action does, and that every one of them is
// in the append-only admin audit log with who, what, target, reason, time,
// IP and device.

const ABANDON = () => mnemonicToEntropy("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about", wordlist);
const R = "Reviewed against the rules";

beforeAll(async () => {
  await Promise.all([NairaKyc.createIndexes(), Song.createIndexes(), Community.createIndexes(), CommunityMember.createIndexes()]);
});
beforeEach(() => {
  jar.clear();
  vi.stubEnv("BERYVA_ENABLED", "true");
  useSimulatedNaira();
});
afterEach(() => {
  setNairaProvidersForTests(null);
  vi.unstubAllEnvs();
});

async function lastAudit(action: string) {
  return AdminAuditLog.findOne({ action }).sort({ at: -1 }).lean();
}

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

describe("the audit log", () => {
  it("is append-only", async () => {
    const a = await makeAdmin("owner");
    const row = await AdminAuditLog.findOne({ adminUserId: new Types.ObjectId(a.userId) });
    expect(row).toBeTruthy();
    await expect(AdminAuditLog.updateOne({ _id: row!._id }, { $set: { action: "edited" } })).rejects.toThrow(/append-only/);
    await expect(AdminAuditLog.deleteOne({ _id: row!._id })).rejects.toThrow(/append-only/);
    row!.action = "edited";
    await expect(row!.save()).rejects.toThrow(/append-only/);
  });

  it("records who, what, target, reason, time, IP and device, and every changing action needs a reason", async () => {
    const a = await makeAdmin("owner");
    const p = await person("t");
    expect(await restrictUser(a.actor, p._id.toString(), { action: "warn", reason: "" })).toMatchObject({ ok: false, reason: "reason_required" });
    expect(await restrictUser(a.actor, p._id.toString(), { action: "warn", reason: R })).toEqual({ ok: true });
    const row = await lastAudit("user_warn");
    expect(row).toMatchObject({ role: "owner", targetType: "user", targetId: p._id.toString(), reason: R, outcome: "ok", ip: "198.51.100.7", device: "Firefox on Linux" });
    expect(row!.adminUserId!.toString()).toBe(a.userId);
    expect(row!.at).toBeInstanceOf(Date);
  });

  it("lists with filters and exports CSV with formula cells escaped; the export is logged", async () => {
    const a = await makeAdmin("compliance");
    const p = await person("csv");
    await addNote(a.actor, p._id.toString(), "first note");
    await restrictUser(a.actor, p._id.toString(), { action: "warn", reason: "=HYPERLINK(\"https://evil.example\")" });
    const list = await listAudit(a.actor, { action: "user_" });
    expect(list.ok && list.items.map((i) => i.action)).toEqual(["user_warn"]);
    const csv = await exportAudit(a.actor, {});
    if (!csv.ok) throw new Error("export failed");
    expect(csv.csv.split("\r\n")[0]).toBe("time,admin,role,action,target type,target,reason,detail,outcome,approval,ip,device");
    expect(csv.csv).toContain(`"'=HYPERLINK(""https://evil.example"")"`);
    expect(await lastAudit("export_audit")).toBeTruthy();
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("plain")).toBe("plain");
  });
});

describe("people", () => {
  it("suspending ends every session and sign-in refuses until it's lifted; admins can't be restricted or act on themselves", async () => {
    const a = await makeAdmin("moderator");
    const p = await person("sus");
    const s1 = await sessionFor(p._id.toString());
    const s2 = await sessionFor(p._id.toString());
    expect(await restrictUser(a.actor, p._id.toString(), { action: "suspend", days: 5, reason: R })).toMatchObject({ ok: false, reason: "bad_input" });
    expect(await restrictUser(a.actor, p._id.toString(), { action: "suspend", days: 7, reason: R })).toEqual({ ok: true });
    expect(await Session.countDocuments({ _id: { $in: [s1, s2] }, revokedAt: { $exists: true } })).toBe(2);
    expect(signInRefusal(await User.findById(p._id).lean())).toMatch(/suspended until/);
    expect(await restrictUser(a.actor, p._id.toString(), { action: "unban", reason: R })).toEqual({ ok: true });
    expect(signInRefusal(await User.findById(p._id).lean())).toBeNull();
    expect(await restrictUser(a.actor, p._id.toString(), { action: "ban", reason: R })).toEqual({ ok: true });
    expect(signInRefusal(await User.findById(p._id).lean())).toMatch(/banned/);

    expect(await restrictUser(a.actor, a.userId, { action: "ban", reason: R })).toMatchObject({ ok: false, reason: "forbidden" });
    const other = await makeAdmin("support");
    expect(await restrictUser(a.actor, other.userId, { action: "ban", reason: R })).toMatchObject({ ok: false, reason: "forbidden" });
    // A suspension that ran out doesn't block sign-in.
    expect(signInRefusal({ restriction: { kind: "suspended", until: new Date(Date.now() - 1000), at: new Date() } })).toBeNull();
  });

  it("force log out ends one session or all; warnings and freezes notify the person", async () => {
    const a = await makeAdmin("support");
    const p = await person("fl");
    const [s1, s2] = [await sessionFor(p._id.toString()), await sessionFor(p._id.toString())];
    expect(await forceLogout(a.actor, p._id.toString(), { sessionId: s1, reason: R })).toEqual({ ok: true, revoked: 1 });
    expect(await Session.findById(s2).lean()).not.toHaveProperty("revokedAt");
    expect(await forceLogout(a.actor, p._id.toString(), { reason: R })).toEqual({ ok: true, revoked: 1 });
    expect(await freezeMoney(a.actor, p._id.toString(), { reason: R })).toEqual({ ok: true });
    const notes = await Notification.find({ userId: p._id, type: "beryl_notice" }).lean();
    expect(notes.map((n) => n.detail)).toEqual(["money_frozen"]);
    expect((await lastAudit("force_logout"))?.detail).toMatch(/all sessions/);
  });

  it("a moderator sees the profile, reports and notes, but no money", async () => {
    const m = await makeAdmin("moderator");
    const c = await makeAdmin("compliance");
    const p = await nairaUser(ABANDON(), { tier: 2, deposit: 50_000 });
    const asMod = await getUser(m.actor, p.user._id.toString());
    expect(asMod.ok && asMod.user.money).toBeNull();
    const asComp = await getUser(c.actor, p.user._id.toString());
    expect(asComp.ok && asComp.user.money).toMatchObject({ kyc: { tier: 2, tier2: { last4: "5678" } }, naira: { balance: "₦500" } });
  });
});

describe("KYC review", () => {
  it("Tier 3 waits for review; approving makes Tier 3, turning down tells the person why; both notify", async () => {
    const c = await makeAdmin("compliance");
    const p = await nairaUser(ABANDON(), { tier: 2 });
    expect(await submitAddress(p.actor, { line1: "12 Admiralty Way", city: "Lekki", state: "Lagos", documentSha256: sha("bill") })).toMatchObject({ ok: true });
    expect((await kycStatus(p.user._id)).tier).toBe(2);
    expect(await submitAddress(p.actor, { line1: "12 Admiralty Way", city: "Lekki", state: "Lagos", documentSha256: sha("bill") })).toMatchObject({ ok: false, reason: "kyc_order" });
    const queue = await listKycQueue(c.actor);
    expect(queue.ok && queue.items).toHaveLength(1);
    expect(queue.ok && queue.items[0]).toMatchObject({ legalName: "Adaeze Okafor", address: { city: "Lekki" } });

    expect(await decideKyc(c.actor, p.user._id.toString(), { approve: false, reason: R })).toMatchObject({ ok: false, reason: "bad_input" });
    expect(await decideKyc(c.actor, p.user._id.toString(), { approve: false, rejectReason: "too_old", reason: R })).toEqual({ ok: true });
    expect((await kycView(p.user._id.toString())).tier3Review).toMatchObject({ status: "rejected", rejectedMessage: expect.stringContaining("older than 3 months") });
    expect(await decideKyc(c.actor, p.user._id.toString(), { approve: true, reason: R })).toMatchObject({ ok: false, reason: "conflict" });

    expect(await submitAddress(p.actor, { line1: "12 Admiralty Way", city: "Lekki", state: "Lagos", documentSha256: sha("bill2") })).toMatchObject({ ok: true });
    expect(await decideKyc(c.actor, p.user._id.toString(), { approve: true, reason: R })).toEqual({ ok: true });
    expect((await kycStatus(p.user._id)).tier).toBe(3);
    const notes = await Notification.find({ userId: p.user._id, type: "beryl_notice" }).sort({ createdAt: 1 }).lean();
    expect(notes.map((n) => n.detail)).toEqual(["kyc_address_rejected", "kyc_address_approved"]);
    expect(await AdminAuditLog.countDocuments({ action: { $in: ["approve_kyc", "reject_kyc"] }, targetId: p.user._id.toString() })).toBe(2);
  });
});

describe("moderation", () => {
  async function community(owner: Types.ObjectId) {
    const c = await Community.create({ name: `Club ${Date.now()}`, nameLower: `club ${Date.now()}`, slug: `club-${Date.now()}`, topic: "music", ownerId: owner, rules: [], joinType: "open" });
    await CommunityMember.create({ communityId: c._id, userId: owner, role: "owner", status: "active" });
    return c;
  }

  it("one queue across videos and community posts, community escalations first; remove notifies the author; keep closes the reports", async () => {
    const m = await makeAdmin("moderator");
    const [author, reporter, owner] = [await person("au"), await person("re"), await person("ow")];
    const video = await ChannelVideo.create({ authorId: author._id, kind: "video", media: { url: "https://res.cloudinary.com/demo/video/upload/v1/x.mp4", publicId: "x" }, caption: "my video" });
    const club = await community(owner._id);
    await CommunityMember.create({ communityId: club._id, userId: author._id, role: "member", status: "active" });
    const post = await CommunityPost.create({ communityId: club._id, authorId: author._id, text: "a post" });
    await Report.create([
      { reporterId: reporter._id, targetType: "video", targetId: video._id, reason: "spam" },
      { reporterId: reporter._id, targetType: "community_post", targetId: post._id, communityId: club._id, reason: "harassment", details: "rude" },
    ]);
    expect(await escalateReports(club._id.toString(), owner._id, post._id.toString())).toEqual({ ok: true });
    const mods = await listReports(club._id.toString(), owner._id);
    expect(mods.ok && mods.items[0]?.escalated).toBe(true);

    const q = await moderationQueue(m.actor);
    if (!q.ok) throw new Error("queue");
    expect(q.items.map((i) => [i.content.targetType, i.escalated])).toEqual([["community_post", true], ["video", false]]);
    expect(JSON.stringify(q.items)).not.toContain(reporter._id.toString());

    expect(await moderate(m.actor, { targetType: "video", targetId: video._id.toString(), action: "remove", reason: R })).toEqual({ ok: true });
    expect(await ChannelVideo.exists({ _id: video._id })).toBeNull();
    expect(await Report.findOne({ targetId: video._id }).lean()).toMatchObject({ status: "reviewed", resolution: "removed" });
    expect(await moderate(m.actor, { targetType: "community_post", targetId: post._id.toString(), action: "keep", reason: R })).toEqual({ ok: true });
    expect(await Report.findOne({ targetId: post._id }).lean()).toMatchObject({ status: "dismissed", resolution: "kept" });
    expect((await Notification.find({ userId: author._id, type: "beryl_notice" }).lean()).map((n) => n.detail)).toEqual(["content_removed"]);
    expect(await moderate(m.actor, { targetType: "video", targetId: video._id.toString(), action: "remove", reason: R })).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("takedowns: logged from a Beryl link, then actioned (content removed) or rejected, once", async () => {
    const m = await makeAdmin("moderator");
    const author = await person("tk");
    const video = await ChannelVideo.create({ authorId: author._id, kind: "video", media: { url: "https://res.cloudinary.com/demo/video/upload/v1/y.mp4", publicId: "y" } });
    expect(parseContentUrl(`https://beryl.example/channels/v/${video._id}`)).toEqual({ targetType: "video", targetId: video._id.toString() });
    expect(parseContentUrl("https://example.com/whatever")).toBeNull();
    const input = { kind: "copyright", name: "Rights Holder Ltd", email: "legal@rights.example", contentUrl: `/channels/v/${video._id}`, description: "This video uses our song without a licence.", receivedAt: "2026-10-20" };
    expect(await logTakedown(m.actor, { ...input, contentUrl: "https://elsewhere.example" })).toMatchObject({ ok: false, reason: "bad_input" });
    const t = await logTakedown(m.actor, input);
    if (!t.ok) throw new Error(t.message);
    expect(t.takedown).toMatchObject({ status: "open", ref: expect.stringMatching(/^T-/), content: { exists: true } });
    expect(await decideTakedown(m.actor, t.takedown.takedownId, { action: "remove", reason: R })).toEqual({ ok: true });
    expect(await ChannelVideo.exists({ _id: video._id })).toBeNull();
    expect(await decideTakedown(m.actor, t.takedown.takedownId, { action: "reject", reason: R })).toMatchObject({ ok: false, reason: "conflict" });
    expect(await lastAudit("takedown_removed")).toBeTruthy();
  });
});

describe("disputes", () => {
  it("open, move through the states, note, assign, attach evidence, resolve; a closed case can't change", async () => {
    const [support, comp] = [await makeAdmin("support"), await makeAdmin("compliance")];
    const [buyer, seller] = [await person("buy"), await person("sel")];
    expect(await openDispute(support.actor, { subject: "Paid, no crypto", buyer: buyer.username, seller: buyer.username, reason: R })).toMatchObject({ ok: false });
    const opened = await openDispute(support.actor, { subject: "Paid, no crypto", buyer: `@${buyer.username}`, seller: seller.username, amount: "25000", asset: "ngn", reason: R });
    if (!opened.ok) throw new Error(opened.message);
    const id = opened.disputeId;
    expect(await moveDispute(support.actor, id, { state: "resolved_buyer", reason: R })).toMatchObject({ ok: false, reason: "forbidden" }); // support can't resolve
    expect(await moveDispute(comp.actor, id, { state: "resolved_buyer", reason: R })).toMatchObject({ ok: false, reason: "conflict" }); // not from "open"
    expect(await moveDispute(support.actor, id, { state: "waiting_seller", reason: R })).toEqual({ ok: true });
    expect(await noteDispute(support.actor, id, { text: "Asked the seller for the bank receipt." })).toEqual({ ok: true });
    expect(await assignDispute(support.actor, id, { adminUserId: comp.userId, reason: R })).toEqual({ ok: true });
    // Evidence: real images and PDFs only, 2 MB at most, served back as stored.
    expect(await addEvidence(support.actor, id, { fileName: "x.png", bytes: Buffer.from("<script>alert(1)</script>"), source: "buyer" })).toMatchObject({ ok: false, reason: "bad_input" });
    expect(await addEvidence(support.actor, id, { fileName: "big.png", bytes: Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]), source: "buyer" })).toMatchObject({ ok: false, reason: "bad_input" });
    const ev = await addEvidence(support.actor, id, { fileName: "receipt <1>.png", bytes: PNG, source: "buyer" });
    if (!ev.ok) throw new Error(ev.message);
    const file = await getEvidence(comp.actor, id, ev.evidenceId);
    expect(file).toMatchObject({ ok: true, contentType: "image/png", fileName: "receipt _1_.png" });
    expect(file.ok && Buffer.compare(file.bytes, PNG)).toBe(0);
    // The file isn't in the case view, only its details.
    expect(JSON.stringify(await DisputeEvidence.findById(ev.evidenceId).lean())).not.toContain('"data"');

    expect(await moveDispute(support.actor, id, { state: "under_review", reason: R })).toEqual({ ok: true });
    expect(await moveDispute(comp.actor, id, { state: "resolved_seller", reason: R })).toEqual({ ok: true });
    const view = await getDispute(comp.actor, id);
    if (!view.ok) throw new Error("view");
    expect(view.dispute).toMatchObject({ state: "resolved_seller", amount: "25000 NGN", moves: [], assignedTo: { userId: comp.userId } });
    expect(view.dispute.timeline.map((t) => t.kind)).toEqual(["opened", "state", "note", "assigned", "evidence", "state", "state"]);
    expect(await noteDispute(comp.actor, id, { text: "late note" })).toMatchObject({ ok: false, reason: "conflict" });
    expect(await moveDispute(comp.actor, id, { state: "under_review", reason: R })).toMatchObject({ ok: false, reason: "conflict" });
  });
});

describe("songs and switches", () => {
  it("turns a song off and on, once each", async () => {
    const m = await makeAdmin("moderator");
    const song = await Song.create({
      title: "Lagos Nights",
      artist: "Test Artist",
      titleLower: "lagos nights",
      artistLower: "test artist",
      audio: { url: "https://res.cloudinary.com/demo/video/upload/v1/s.mp3", publicId: "s" },
      durationSeconds: 120,
      licence: { type: "owned", source: "Beryl", reference: "INV-1", grantedBy: "Owner", grantedAt: new Date(), limits: "none" },
    });
    expect(await setSongStatus(m.actor, song._id.toString(), { status: "disabled", reason: R })).toEqual({ ok: true });
    expect(await setSongStatus(m.actor, song._id.toString(), { status: "disabled", reason: R })).toMatchObject({ ok: false, reason: "conflict" });
    expect((await Song.findById(song._id).lean())?.status).toBe("disabled");
    expect(await setSongStatus(m.actor, song._id.toString(), { status: "active", reason: R })).toEqual({ ok: true });
    expect(await lastAudit("enable_song")).toBeTruthy();
  });

  it("pausing is logged with the reason", async () => {
    const s = await makeAdmin("support");
    expect(await pauseSwitch(s.actor, "swaps", { reason: R })).toEqual({ ok: true });
    expect(await lastAudit("pause_switch")).toMatchObject({ targetId: "swaps", reason: R, role: "support" });
  });
});
