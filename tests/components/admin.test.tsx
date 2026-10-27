import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ROLE_PERMISSIONS, type AdminRole } from "@/lib/admin/config";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/admin", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/admin/webauthn", () => ({ passkeysSupported: () => true, createAdminPasskey: vi.fn(), getAdminPasskey: vi.fn() }));

import { AdminShell } from "@/components/admin/shell";
import { AdminApprovals } from "@/components/admin/approvals";
import { AdminUserPage } from "@/components/admin/user-page";
import { AdminSwitches } from "@/components/admin/switches";
import { AdminDashboard } from "@/components/admin/dashboard";
import { noticeText } from "@/lib/notices";
import { describeNotification } from "@/lib/notifications";

// Phase A-1: the console's main screens.

let routes: [string, unknown][] = [];
let calls: { key: string; body: unknown }[] = [];

beforeEach(() => {
  routes = [];
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      calls.push({ key, body: init?.body && typeof init.body === "string" ? JSON.parse(init.body) : null });
      const hit = routes.find(([k]) => key.startsWith(k));
      const out = (typeof hit?.[1] === "function" ? (hit[1] as () => unknown)() : hit?.[1]) ?? { ok: true };
      const isError = typeof out === "object" && out !== null && "__status" in (out as object);
      return { ok: !isError, status: isError ? (out as { __status: number }).__status : 200, json: async () => out };
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const withClient = (node: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);

const me = (role: AdminRole) => ({ role, permissions: ROLE_PERMISSIONS[role], idleMinutes: 15, factors: [] });
const person = (n: string) => ({ userId: n.padEnd(24, "0").slice(0, 24), name: `Person ${n}`, username: `p${n}`, avatarUrl: null });

describe("the door", () => {
  it("first time: asks for the setup code before either factor can be set up", async () => {
    routes.push(["GET /api/admin/door", { door: { role: "owner", name: "Ada", hasPasskey: false, hasTotp: false, needsSetup: true }, steppedUp: false }]);
    withClient(<AdminShell>console</AdminShell>);
    expect(await screen.findByRole("heading", { name: "Set up your sign-in" })).toBeInTheDocument();
    const passkey = screen.getByRole("button", { name: /Set up a passkey/ });
    const app = screen.getByRole("button", { name: /Use an authenticator app/ });
    expect(passkey).toBeDisabled();
    expect(app).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Setup code"), "abcde-23456");
    expect(app).toBeEnabled();
    routes.push(["POST /api/admin/setup/totp/start", { challengeId: "c".repeat(24), secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", uri: "otpauth://totp/Beryl%20admin:ada?secret=JBSW" }]);
    await userEvent.click(app);
    expect(await screen.findByRole("img", { name: "Authenticator setup code" })).toBeInTheDocument();
    expect(screen.getByText(/isn't shown again/)).toBeInTheDocument();
    expect(calls.find((c) => c.key === "POST /api/admin/setup/totp/start")?.body).toEqual({ setupCode: "ABCDE-23456" });
    expect(screen.queryByText("console")).not.toBeInTheDocument();
  });

  it("step-up with an authenticator code, then the console shows only this role's sections", async () => {
    let stepped = false;
    routes.push(["GET /api/admin/door", () => ({ door: { role: "moderator", name: "Ada", hasPasskey: false, hasTotp: true, needsSetup: false }, steppedUp: stepped })]);
    routes.push(["GET /api/admin/session", me("moderator")]);
    routes.push([
      "POST /api/admin/step-up/totp",
      () => {
        stepped = true;
        return { steppedUp: true };
      },
    ]);
    withClient(<AdminShell>console body</AdminShell>);
    expect(await screen.findByRole("heading", { name: "Confirm it's you" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("6-digit code");
    await userEvent.type(screen.getByLabelText("Code from your authenticator app"), "123456");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("console body")).toBeInTheDocument();
    const nav = await screen.findByRole("navigation", { name: "Console" });
    await waitFor(() => expect(within(nav).getByRole("link", { name: /Moderation/ })).toBeInTheDocument());
    expect(within(nav).queryByRole("link", { name: /Money/ })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: /KYC/ })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: /Audit log/ })).not.toBeInTheDocument();
  });
});

describe("approvals", () => {
  const approval = (mine: boolean) => ({
    approvalId: (mine ? "a" : "b").repeat(24),
    kind: "ledger_adjustment",
    kindLabel: "Ledger adjustment",
    summary: "Add ₦2,500 to @ada's naira balance",
    reason: "Deposit landed twice at the bank",
    status: "pending",
    targetType: "user",
    targetId: "c".repeat(24),
    requestedBy: { userId: "d".repeat(24), name: "Kemi" },
    requestedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    decidedBy: null,
    decidedAt: null,
    decisionReason: null,
    result: null,
    mine,
  });

  it("your own request can only be cancelled; someone else's can be approved, with a written reason", async () => {
    routes.push(["GET /api/admin/approvals", { items: [approval(true), approval(false)] }]);
    withClient(<AdminApprovals />);
    expect(await screen.findByText("Waiting for another admin.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Approve and run it" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("at least 10 characters");
    expect(calls.some((c) => c.key.startsWith("POST /api/admin/approvals/"))).toBe(false);
    await userEvent.type(within(dialog).getByLabelText("Reason"), "Matches the bank statement");
    await userEvent.click(within(dialog).getByRole("button", { name: "Approve and run it" }));
    await waitFor(() => expect(calls.find((c) => c.key === `POST /api/admin/approvals/${"b".repeat(24)}`)?.body).toEqual({ id: "b".repeat(24), approve: true, reason: "Matches the bank statement" }));
  });
});

describe("a person's page", () => {
  const view = (withMoney: boolean, frozen = false) => ({
    user: {
      profile: { ...person("1"), email: "ada@example.test", phone: "•••• 4567", phoneVerified: true, bio: null, hasChannel: false, createdAt: new Date().toISOString(), lastSeenAt: null, restriction: null, adminRole: null, signInWallets: [] },
      sessions: [{ sessionId: "e".repeat(24), label: "Chrome on Windows", createdAt: new Date().toISOString(), lastActiveAt: new Date().toISOString() }],
      reports: [],
      notes: [],
      money: withMoney
        ? {
            kyc: { tier: 2, tier2: { method: "bvn", last4: "5678", legalName: "Ada Obi", verifiedAt: new Date().toISOString() }, tier3: null, tier3Pending: false },
            naira: { balance: "₦12,500", account: null, ops: [] },
            limits: { perTransfer: "₦500,000", dailyOut: "₦1,000,000", tradePerOrder: "₦500,000", tradeDaily: "₦1,000,000", raisedUntil: null },
            frozen: frozen ? { at: new Date().toISOString(), reason: "Fraud report", by: person("9") } : null,
            wallet: null,
            linkedWallets: [],
            sends: [],
            approvals: [],
          }
        : null,
    },
  });

  it("a moderator sees no money and no money actions", async () => {
    routes.push(["GET /api/admin/session", me("moderator")], ["GET /api/admin/users/", view(false)]);
    withClient(<AdminUserPage userId={"1".padEnd(24, "0")} />);
    expect(await screen.findByRole("heading", { name: "Person 1" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Suspend" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Money" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Freeze money" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Log out everywhere" })).not.toBeInTheDocument();
  });

  it("compliance sees the last 4 digits only, can freeze, and only asks to unfreeze", async () => {
    routes.push(["GET /api/admin/session", me("compliance")], ["GET /api/admin/users/", view(true, true)]);
    withClient(<AdminUserPage userId={"1".padEnd(24, "0")} />);
    expect(await screen.findByText("BVN ending 5678, Ada Obi")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Ask to unfreeze" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Freeze money" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ask to unfreeze" }));
    expect(await screen.findByText(/Another admin has to approve it/)).toBeInTheDocument();
  });
});

describe("kill switches and the dashboard", () => {
  const switches = { items: [{ key: "sends", label: "Crypto sends", paused: true, message: "Sending crypto is paused.", changedBy: person("2"), changedAt: new Date().toISOString(), resumeRequested: false }, { key: "swaps", label: "Swaps", paused: false, message: "x", changedBy: null, changedAt: null, resumeRequested: false }] };

  it("support can pause but not ask to turn back on; compliance can ask", async () => {
    routes.push(["GET /api/admin/session", me("support")], ["GET /api/admin/switches", switches]);
    const { unmount } = withClient(<AdminSwitches />);
    expect(await screen.findByText(/People see: .Sending crypto is paused/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Ask to turn back on" })).not.toBeInTheDocument());
    unmount();
    routes = [["GET /api/admin/session", me("compliance")], ["GET /api/admin/switches", switches]];
    withClient(<AdminSwitches />);
    expect(await screen.findByRole("button", { name: "Ask to turn back on" })).toBeInTheDocument();
  });

  it("the dashboard shows pauses, waiting approvals and queues", async () => {
    routes.push([
      "GET /api/admin/dashboard",
      {
        dashboard: {
          people: { new24h: 4, new7d: 20, restricted: 1 },
          moderation: { openReports: 3, escalated: 1, openTakedowns: 0 },
          kyc: { pending: 2, oldestAt: new Date().toISOString() },
          disputes: { open: 1, unassigned: 1 },
          money: null,
          approvalsWaiting: 2,
          pauses: [{ key: "trades", message: "x", since: new Date().toISOString() }],
        },
      },
    ]);
    withClient(<AdminDashboard />);
    expect(await screen.findByText(/Buying and selling crypto with naira/)).toBeInTheDocument();
    expect(screen.getByText("2 requests wait for a second admin")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Waiting KYC/ })).toHaveTextContent("2");
  });
});

describe("copy", () => {
  it("notices read as plain sentences", () => {
    expect(noticeText("kyc_address_rejected")).toMatch(/Open Verify/);
    expect(describeNotification({ type: "beryl_notice", detail: "money_frozen", actor: null } as never)).toEqual({ actorName: "Beryl", action: expect.stringContaining("Your balance is safe") });
  });

  it("no em dashes or banned words in the console's text", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, name.name);
        if (name.isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name.name)) files.push(p);
      }
    };
    for (const d of ["components/admin", "app/(admin)", "lib/admin", "server/admin"]) walk(join(process.cwd(), d));
    files.push(join(process.cwd(), "lib/notices.ts"), join(process.cwd(), "components/beryva/money-pause-banner.tsx"), join(process.cwd(), "lib/beryva/naira/kyc-review.ts"));
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      expect(text, f).not.toMatch(/—/);
      expect(text, f).not.toMatch(/\b(elevate|unleash|seamless|revolutioni[sz]e|supercharge|empower|game-changer|cutting-edge)\b/i);
    }
  });
});
