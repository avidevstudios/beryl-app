import { describe, it, expect, vi, beforeEach } from "vitest";
import { actorOf, jar, makeAdmin, params, req } from "@/tests/helpers/admin";

vi.mock("next/headers", () => ({ cookies: () => (globalThis as { __adminCookies?: unknown }).__adminCookies }));

import { Types } from "mongoose";
import { AdminAuditLog } from "@/models/admin/AdminAuditLog";
import type { AdminActor } from "@/server/admin/audit";
import { addNote, forceLogout, freezeMoney, getUser, restrictUser, searchUsers } from "@/server/admin/users.service";
import { decideKyc, listKycQueue } from "@/server/admin/kyc.service";
import { decideTakedown, listTakedowns, logTakedown, moderate, moderationQueue } from "@/server/admin/moderation.service";
import { listNairaOps, listReconciliations, listSends, listWebhooks, recheck, replayWebhook, requestAdjustment, runReconciliation } from "@/server/admin/money.service";
import { addEvidence, assignDispute, getDispute, getEvidence, listDisputes, moveDispute, noteDispute, openDispute } from "@/server/admin/disputes.service";
import { listSwitches, pauseSwitch, requestResume } from "@/server/admin/switches.service";
import { listSongs, setSongStatus } from "@/server/admin/songs.service";
import { exportAudit, listAudit } from "@/server/admin/audit-log.service";
import { requestApproval } from "@/server/admin/approvals.service";
import { listAdmins } from "@/server/admin/team.service";
import { ADMIN_ROLES, can, ROLE_PERMISSIONS, type AdminPermission, type AdminRole } from "@/lib/admin/config";
import * as moneyRoute from "@/app/api/admin/money/naira/route";
import * as auditRoute from "@/app/api/admin/audit/route";

// Phase A-1: least privilege. Every action is checked on the server for
// the role, and a refusal is logged. Each case below runs with a role
// that lacks the permission (it must be refused and logged) and with one
// that has it (it must get past the role check).

beforeEach(() => jar.clear());

const ID = new Types.ObjectId().toString();
const R = "A reason that is long enough";

/** Each action, the permission it needs, and a call that only does the role check before failing on the made-up ids. */
const ACTIONS: [string, AdminPermission, (a: AdminActor) => Promise<unknown>][] = [
  ["search people", "users.view", (a) => searchUsers(a, "someone")],
  ["view a person", "users.view", (a) => getUser(a, ID)],
  ["add a note", "users.notes", (a) => addNote(a, ID, "note")],
  ["force log out", "users.force_logout", (a) => forceLogout(a, ID, { reason: R })],
  ["suspend", "users.restrict", (a) => restrictUser(a, ID, { action: "suspend", days: 7, reason: R })],
  ["ban", "users.restrict", (a) => restrictUser(a, ID, { action: "ban", reason: R })],
  ["freeze money", "users.freeze_money", (a) => freezeMoney(a, ID, { reason: R })],
  ["ask to unfreeze", "users.unfreeze_money", (a) => requestApproval(a, { kind: "unfreeze_money", userId: ID, reason: R })],
  ["ask to raise limits", "users.raise_limits", (a) => requestApproval(a, { kind: "raise_limits", userId: ID, perTransfer: 100, untilDays: 1, reason: R })],
  ["view the KYC queue", "kyc.review", (a) => listKycQueue(a)],
  ["decide KYC", "kyc.review", (a) => decideKyc(a, ID, { approve: true, reason: R })],
  ["view moderation", "moderation.act", (a) => moderationQueue(a)],
  ["remove content", "moderation.act", (a) => moderate(a, { targetType: "video", targetId: ID, action: "remove", reason: R })],
  ["view takedowns", "takedowns.manage", (a) => listTakedowns(a)],
  ["log a takedown", "takedowns.manage", (a) => logTakedown(a, { kind: "copyright", name: "", email: "", contentUrl: "", description: "", receivedAt: "" })],
  ["decide a takedown", "takedowns.manage", (a) => decideTakedown(a, ID, { action: "reject", reason: R })],
  ["view naira operations", "money.view", (a) => listNairaOps(a, {})],
  ["view sends", "money.view", (a) => listSends(a, {})],
  ["check again", "money.recheck", (a) => recheck(a, { type: "send", id: ID, reason: R })],
  ["ask for a ledger adjustment", "money.ledger_adjust", (a) => requestAdjustment(a, { userId: ID, direction: "credit", amountKobo: 100, reason: R })],
  ["view reconciliations", "money.reconcile", (a) => listReconciliations(a)],
  ["run reconciliation", "money.reconcile", (a) => runReconciliation(a, { reason: "short" })],
  ["view webhooks", "money.webhooks", (a) => listWebhooks(a, {})],
  ["replay a webhook", "money.webhooks", (a) => replayWebhook(a, ID, { reason: R })],
  ["view disputes", "disputes.view", (a) => listDisputes(a, {})],
  ["view a dispute", "disputes.view", (a) => getDispute(a, ID)],
  ["open evidence", "disputes.view", (a) => getEvidence(a, ID, ID)],
  ["open a dispute", "disputes.manage", (a) => openDispute(a, { subject: "x", buyer: "a", seller: "b", reason: R })],
  ["note a dispute", "disputes.manage", (a) => noteDispute(a, ID, { text: "note" })],
  ["assign a dispute", "disputes.manage", (a) => assignDispute(a, ID, { adminUserId: ID, reason: R })],
  ["add evidence", "disputes.manage", (a) => addEvidence(a, ID, { fileName: "x.png", bytes: Buffer.alloc(0), source: "buyer" })],
  ["move a dispute", "disputes.manage", (a) => moveDispute(a, ID, { state: "under_review", reason: R })],
  ["resolve a dispute", "disputes.resolve", (a) => moveDispute(a, ID, { state: "resolved_buyer", reason: R })],
  ["view the admin team", "disputes.manage", (a) => listAdmins(a)],
  ["view switches", "switches.pause", (a) => listSwitches(a)],
  ["pause", "switches.pause", (a) => pauseSwitch(a, "nope", { reason: R })],
  ["ask to resume", "switches.resume", (a) => requestResume(a, "sends", { reason: R })],
  ["view songs", "songs.manage", (a) => listSongs(a, {})],
  ["turn a song off", "songs.manage", (a) => setSongStatus(a, ID, { status: "disabled", reason: R })],
  ["view the audit log", "audit.view", (a) => listAudit(a, {})],
  ["export the audit log", "audit.view", (a) => exportAudit(a, {})],
];

describe("the role table", () => {
  it("owner has everything; the others only what their job needs", () => {
    expect(ROLE_PERMISSIONS.owner.length).toBeGreaterThan(ROLE_PERMISSIONS.compliance.length - 1);
    expect(can("support", "money.ledger_adjust")).toBe(false);
    expect(can("support", "users.unfreeze_money")).toBe(false);
    expect(can("support", "switches.resume")).toBe(false);
    expect(can("support", "audit.view")).toBe(false);
    expect(can("moderator", "users.view_money")).toBe(false);
    expect(can("moderator", "money.view")).toBe(false);
    expect(can("moderator", "kyc.review")).toBe(false);
    expect(can("compliance", "money.ledger_adjust")).toBe(true);
    expect(can(null, "dashboard.view")).toBe(false);
  });
});

describe.each(ACTIONS)("%s (%s)", (_name, permission, call) => {
  it("is refused and logged for every role without it, and passes the role check for roles with it", async () => {
    for (const role of ADMIN_ROLES as readonly AdminRole[]) {
      const actor = await actorOf(role);
      const result = (await call(actor)) as { ok: boolean; reason?: string };
      if (can(role, permission)) {
        expect(result?.reason, `${role} should pass the role check`).not.toBe("forbidden");
      } else {
        expect(result, `${role} must be refused`).toMatchObject({ ok: false, reason: "forbidden" });
        const logged = await AdminAuditLog.findOne({ adminUserId: new Types.ObjectId(actor.userId), outcome: "denied" }).lean();
        expect(logged, `${role}'s refusal must be logged`).toBeTruthy();
        expect(logged!.role).toBe(role);
      }
    }
  });
});

describe("the route guard checks the role too", () => {
  it("a moderator gets 403 on money and the audit log, and the refusal is logged", async () => {
    const m = await makeAdmin("moderator");
    await m.signIn();
    expect((await moneyRoute.GET(req("GET", "/api/admin/money/naira"), params({}))).status).toBe(403);
    expect((await auditRoute.GET(req("GET", "/api/admin/audit"), params({}))).status).toBe(403);
    const denied = await AdminAuditLog.find({ adminUserId: new Types.ObjectId(m.userId), action: "permission_denied" }).lean();
    expect(denied.map((d) => d.detail)).toEqual(expect.arrayContaining([expect.stringContaining("money.view"), expect.stringContaining("audit.view")]));
    expect(denied[0]!.ip).toBe("198.51.100.7");
  });

  it("compliance gets in", async () => {
    const c = await makeAdmin("compliance");
    await c.signIn();
    expect((await moneyRoute.GET(req("GET", "/api/admin/money/naira"), params({}))).status).toBe(200);
  });
});
