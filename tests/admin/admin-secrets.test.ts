import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jar, makeAdmin, params, req } from "@/tests/helpers/admin";

vi.mock("next/headers", () => ({ cookies: () => (globalThis as { __adminCookies?: unknown }).__adminCookies }));

import { mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { User } from "@/models/User";
import { AdminCredential, AdminSession, AdminSetupCode } from "@/models/admin/AdminAuth";
import { setNairaProvidersForTests } from "@/server/beryva/naira/providers";
import { setSendChainsForTests } from "@/server/beryva/send/chains";
import { nairaUser, useSimulatedNaira } from "@/tests/helpers/naira";
import { FakeNetworks } from "@/tests/helpers/fake-chains";
import * as userRoute from "@/app/api/admin/users/[userId]/route";
import * as usersRoute from "@/app/api/admin/users/route";
import * as sessionRoute from "@/app/api/admin/session/route";
import * as doorRoute from "@/app/api/admin/door/route";
import * as dashboardRoute from "@/app/api/admin/dashboard/route";
import * as auditRoute from "@/app/api/admin/audit/route";
import * as nairaOpsRoute from "@/app/api/admin/money/naira/route";
import * as sendsRoute from "@/app/api/admin/money/sends/route";

// Phase A-1: the console never shows a full BVN or NIN, a recovery phrase,
// a private key, a session token or any other secret. Checked on the JSON
// the routes really send.

const WORDS = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const FULL_BVN = "22212345678"; // what tests/helpers/naira.ts submits for Tier 2
const PHONE = "+2348031234567";

beforeEach(() => {
  jar.clear();
  vi.stubEnv("BERYVA_ENABLED", "true");
  setSendChainsForTests(new FakeNetworks().chains());
  useSimulatedNaira();
});
afterEach(() => {
  setSendChainsForTests(null);
  setNairaProvidersForTests(null);
  vi.unstubAllEnvs();
});

const FORBIDDEN = [FULL_BVN, PHONE, "abandon abandon", "tokenHash", "codeHash", "totpSecret", "refreshTokenHash", "passwordHash", "privateKey", "mnemonic", "intentHash", "idempotencyKey", '"unsigned"', '"signed"', "lockProof", "oprf", "prfSalt", "rawBody"];

function clean(body: string) {
  for (const bad of FORBIDDEN) expect(body, `must not contain ${bad}`).not.toContain(bad);
}

describe("no secrets or full ids in admin responses", () => {
  it("person page, search, money lists, dashboard, audit log, door and session", async () => {
    const p = await nairaUser(mnemonicToEntropy(WORDS, wordlist), { tier: 2, deposit: 20_000 });
    await User.updateOne({ _id: p.user._id }, { $set: { phoneNumber: PHONE } });
    const owner = await makeAdmin("owner");
    await owner.signIn();

    const bodies = [
      await userRoute.GET(req("GET", `/api/admin/users/${p.user._id}`), params({ userId: p.user._id.toString() })),
      await usersRoute.GET(req("GET", `/api/admin/users?q=${encodeURIComponent(PHONE)}`), params({})),
      await nairaOpsRoute.GET(req("GET", "/api/admin/money/naira"), params({})),
      await sendsRoute.GET(req("GET", "/api/admin/money/sends"), params({})),
      await dashboardRoute.GET(req("GET", "/api/admin/dashboard"), params({})),
      await auditRoute.GET(req("GET", "/api/admin/audit"), params({})),
      await doorRoute.GET(req("GET", "/api/admin/door")),
      await sessionRoute.GET(req("GET", "/api/admin/session")),
    ];
    for (const res of bodies) {
      expect(res.status).toBe(200);
      clean(await res.text());
    }
    const page = await (await userRoute.GET(req("GET", `/api/admin/users/${p.user._id}`), params({ userId: p.user._id.toString() }))).json();
    // What is shown instead: the last 4 digits, and the phone's last 4.
    expect(page.user.money.kyc.tier2.last4).toBe("5678");
    expect(page.user.profile.phone).toBe("•••• 4567");
    // The search by phone found them without echoing the number back.
    const found = await (await usersRoute.GET(req("GET", `/api/admin/users?q=${encodeURIComponent(PHONE)}`), params({}))).json();
    expect(found.items).toEqual([expect.objectContaining({ userId: p.user._id.toString(), matchedBy: "phone" })]);
    // The admin's own session token and authenticator secret aren't stored in a usable form either.
    for (const doc of [await AdminSession.find({}).lean(), await AdminCredential.find({}).lean(), await AdminSetupCode.find({}).lean()]) {
      const raw = JSON.stringify(doc);
      expect(raw).not.toContain(owner.token);
      expect(raw).not.toContain(owner.secret.toString("hex"));
    }
  });
});
