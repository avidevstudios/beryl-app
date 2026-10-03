import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { JoinGroupCard } from "@/components/group/join-group-card";
import { GroupInviteLink } from "@/components/group/group-invite-link";
import { GroupJoinRequests } from "@/components/group/group-join-requests";
import { describeNotification } from "@/lib/notifications";
import type { GroupInvitePreview, GroupInviteStatus } from "@/types/api";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const TOKEN = "t".repeat(43);

function wrap(ui: ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>
  );
}

function respond(routes: Record<string, (init?: RequestInit) => { status?: number; body: unknown }>) {
  return vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    const handler = routes[key];
    if (!handler) throw new Error(`unexpected fetch ${key}`);
    const { status = 200, body } = handler(init);
    return { ok: status < 400, status, json: async () => body };
  });
}

const preview = (overrides: Partial<GroupInvitePreview> = {}): GroupInvitePreview => ({
  groupId: "g1",
  name: "Travel Buddies",
  avatarUrl: null,
  memberCount: 12,
  approvalRequired: false,
  viewerStatus: "none",
  ...overrides,
});

afterEach(() => {
  vi.unstubAllGlobals();
  push.mockReset();
});

describe("JoinGroupCard", () => {
  it("shows only name and member count, joins, and opens the group", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      respond({
        [`GET /api/invites/${TOKEN}`]: () => ({ body: { preview: preview() } }),
        [`POST /api/invites/${TOKEN}/join`]: () => ({ body: { status: "joined", groupId: "g1" } }),
      })
    );
    wrap(<JoinGroupCard token={TOKEN} />);
    expect(await screen.findByRole("heading", { name: "Travel Buddies" })).toBeInTheDocument();
    expect(screen.getByText("12 members")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Join group" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/groups/g1"));
  });

  it("with approvals on: Request to join → Request sent → Cancel", async () => {
    const user = userEvent.setup();
    let status: GroupInvitePreview["viewerStatus"] = "none";
    const fetchMock = respond({
      [`GET /api/invites/${TOKEN}`]: () => ({ body: { preview: preview({ approvalRequired: true, viewerStatus: status }) } }),
      [`POST /api/invites/${TOKEN}/join`]: () => {
        status = "pending";
        return { body: { status: "requested", groupId: "g1" } };
      },
      ["DELETE /api/groups/g1/join-requests"]: () => {
        status = "none";
        return { body: { cancelled: true } };
      },
    });
    vi.stubGlobal("fetch", fetchMock);
    wrap(<JoinGroupCard token={TOKEN} />);

    await user.click(await screen.findByRole("button", { name: "Request to join" }));
    expect(await screen.findByText("Request sent")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel request" }));
    expect(await screen.findByRole("button", { name: "Request to join" })).toBeInTheDocument();
  });

  it("a bad link shows the generic message", async () => {
    vi.stubGlobal(
      "fetch",
      respond({
        [`GET /api/invites/${TOKEN}`]: () => ({
          status: 404,
          body: { error: { message: "This invite link is invalid or has expired.", code: "invalid_link" } },
        }),
      })
    );
    wrap(<JoinGroupCard token={TOKEN} />);
    expect(await screen.findByText("This invite link is invalid or has expired.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Join/ })).not.toBeInTheDocument();
  });
});

describe("GroupInviteLink", () => {
  const status = (overrides: Partial<GroupInviteStatus>): GroupInviteStatus => ({
    state: "none",
    expiresAt: null,
    maxUses: null,
    useCount: 0,
    createdAt: null,
    canCreate: true,
    canManage: true,
    ...overrides,
  });

  it("creates a link with the chosen settings, shows it once and copies it", async () => {
    const user = userEvent.setup();
    const fetchMock = respond({
      ["GET /api/groups/g1/invite"]: () => ({ body: { invite: status({}) } }),
      ["POST /api/groups/g1/invite"]: () => ({
        body: { token: TOKEN, invite: status({ state: "active", maxUses: 10, expiresAt: new Date(Date.now() + 86400_000).toISOString() }) },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    wrap(<GroupInviteLink groupId="g1" onError={() => {}} />);

    await user.selectOptions(await screen.findByLabelText("Expires after"), "1d");
    await user.selectOptions(screen.getByLabelText("Max uses"), "10");
    await user.click(screen.getByRole("button", { name: "Create link" }));

    const input = await screen.findByLabelText("Invite link");
    expect(input).toHaveValue(`${window.location.origin}/join/${TOKEN}`);
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(JSON.parse(post[1].body as string)).toEqual({ expiresIn: "1d", maxUses: 10 });

    await user.click(screen.getByRole("button", { name: "Copy" }));
    // userEvent.setup() provides the clipboard.
    expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/join/${TOKEN}`);
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset link" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revoke" })).toBeInTheDocument();
  });

  it("a member who can't manage sees an active link's usage but no reset/revoke", async () => {
    vi.stubGlobal(
      "fetch",
      respond({
        ["GET /api/groups/g1/invite"]: () => ({
          body: { invite: status({ state: "active", useCount: 3, maxUses: 10, canManage: false }) },
        }),
      })
    );
    wrap(<GroupInviteLink groupId="g1" onError={() => {}} />);
    expect(await screen.findByText(/3 of 10 used/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset link" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revoke" })).not.toBeInTheDocument();
  });
});

describe("GroupJoinRequests", () => {
  it("lists requests and approves one", async () => {
    const user = userEvent.setup();
    const fetchMock = respond({
      ["GET /api/groups/g1/join-requests"]: () => ({
        body: {
          requests: [
            { userId: "u1", name: "Ann", username: "ann", avatarUrl: null, via: "link", invitedBy: null, createdAt: new Date().toISOString() },
            {
              userId: "u2",
              name: "Bob",
              username: "bob",
              avatarUrl: null,
              via: "member_add",
              invitedBy: { userId: "u3", name: "Cat" },
              createdAt: new Date().toISOString(),
            },
          ],
        },
      }),
      ["POST /api/groups/g1/join-requests/u1/approve"]: () => ({ body: { approved: true } }),
    });
    vi.stubGlobal("fetch", fetchMock);
    wrap(<GroupJoinRequests groupId="g1" onError={() => {}} />);

    expect(await screen.findByText("Join requests (2)")).toBeInTheDocument();
    expect(screen.getByText(/via invite link/)).toBeInTheDocument();
    expect(screen.getByText(/added by Cat/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Approve Ann" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/groups/g1/join-requests/u1/approve", expect.objectContaining({ method: "POST" }))
    );
  });
});

describe("join notification wording", () => {
  it("words both new types", () => {
    const base = {
      notificationId: "n",
      read: false,
      createdAt: new Date().toISOString(),
      actor: { userId: "u", name: "Ann", username: "ann", avatarUrl: null },
      group: { groupId: "g1", name: "Travel Buddies" },
      chatId: null,
      emoji: null,
      href: null,
    };
    expect(describeNotification({ ...base, type: "group_join_request" }).action).toBe("requested to join Travel Buddies");
    expect(describeNotification({ ...base, type: "group_join_approved" }).action).toBe("approved your request to join Travel Buddies");
  });
});
