import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { DesktopNotificationsToggle } from "@/components/notifications/desktop-notifications-toggle";
import { describeNotification, shouldShowDesktopNotification } from "@/lib/notifications";
import type { AppNotification, NotificationPage } from "@/types/api";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

function notification(overrides: Partial<AppNotification>): AppNotification {
  return {
    notificationId: "n1",
    type: "follow",
    read: false,
    createdAt: new Date(Date.now() - 2 * 60_000).toISOString(),
    actor: { userId: "u1", name: "Sarah Daily", username: "sarah", avatarUrl: null },
    group: null,
    chatId: null,
    emoji: null,
    href: "/u/u1",
    ...overrides,
  };
}

describe("describeNotification", () => {
  it("words every type", () => {
    const g = { groupId: "g1", name: "Travel Buddies" };
    expect(describeNotification(notification({ type: "follow" }))).toEqual({ actorName: "Sarah Daily", action: "started following you" });
    expect(describeNotification(notification({ type: "friendship" })).action).toBe("followed you back — you're now friends");
    expect(describeNotification(notification({ type: "group_added", group: g })).action).toBe("added you to Travel Buddies");
    expect(describeNotification(notification({ type: "group_admin", group: g })).action).toBe("made you an admin of Travel Buddies");
    expect(describeNotification(notification({ type: "message_reaction", emoji: "❤️" })).action).toBe("reacted ❤️ to your message");
    expect(describeNotification(notification({ type: "message_reaction", emoji: "👍", group: g })).action).toBe(
      "reacted 👍 to your message in Travel Buddies"
    );
  });
});

describe("shouldShowDesktopNotification", () => {
  const base = { tabHidden: true, enabled: true, permission: "granted" as const, muted: false, isOwn: false };
  it("only when hidden, opted in, granted, not muted and not your own", () => {
    expect(shouldShowDesktopNotification(base)).toBe(true);
    expect(shouldShowDesktopNotification({ ...base, tabHidden: false })).toBe(false);
    expect(shouldShowDesktopNotification({ ...base, enabled: false })).toBe(false);
    expect(shouldShowDesktopNotification({ ...base, permission: "default" })).toBe(false);
    expect(shouldShowDesktopNotification({ ...base, muted: true })).toBe(false);
    expect(shouldShowDesktopNotification({ ...base, isOwn: true })).toBe(false);
  });
});

describe("NotificationBell", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const page: NotificationPage = {
    items: [
      notification({}),
      notification({ notificationId: "n2", type: "group_added", read: true, group: { groupId: "g1", name: "Travel Buddies" }, href: "/groups/g1" }),
    ],
    nextCursor: null,
    unreadCount: 3,
  };

  beforeEach(() => {
    fetchMock = vi.fn().mockImplementation(async (url: string) => ({
      ok: true,
      json: async () =>
        String(url).includes("unread-count") ? { unreadCount: 3 } : String(url).includes("read") ? { read: true } : page,
    }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const renderBell = () =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <NotificationBell />
      </QueryClientProvider>
    );

  it("shows the unread count and opens the panel with the latest notifications", async () => {
    const user = userEvent.setup();
    renderBell();
    const bell = await screen.findByRole("button", { name: "Notifications, 3 unread" });
    expect(bell).toHaveTextContent("3");

    await user.click(bell);
    expect(await screen.findByText("started following you")).toBeInTheDocument();
    expect(screen.getByText("added you to Travel Buddies")).toBeInTheDocument();
    expect(screen.getAllByText("2m ago")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "View all notifications" })).toHaveAttribute("href", "/notifications");
  });

  it("marks one read on open, and all read from the panel", async () => {
    const user = userEvent.setup();
    renderBell();
    await user.click(await screen.findByRole("button", { name: /Notifications/ }));
    await user.click(await screen.findByText("Mark all read"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/notifications/read-all", expect.objectContaining({ method: "POST" })));

    await user.click(await screen.findByRole("button", { name: /Sarah Daily started following you/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/notifications/n1/read", expect.objectContaining({ method: "POST" })));
  });
});

describe("DesktopNotificationsToggle", () => {
  let requestPermission: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    window.localStorage.clear();
    requestPermission = vi.fn().mockResolvedValue("granted");
    vi.stubGlobal("Notification", Object.assign(vi.fn(), { permission: "default", requestPermission }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("never asks for permission on render — only when the user turns it on", async () => {
    const user = userEvent.setup();
    render(<DesktopNotificationsToggle />);
    const toggle = await screen.findByRole("switch", { name: "Desktop notifications" });
    expect(requestPermission).not.toHaveBeenCalled();
    expect(toggle).toHaveAttribute("aria-checked", "false");

    await user.click(toggle);
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("beryl:desktop-notifications")).toBe("on");
  });
});
