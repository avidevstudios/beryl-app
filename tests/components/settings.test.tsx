import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ReactElement } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PrivacySettingsForm } from "@/components/settings/privacy-settings-form";
import { NotificationPrefsForm } from "@/components/settings/notification-prefs-form";
import { SessionsList } from "@/components/settings/sessions-list";
import { BlockedUsersList } from "@/components/settings/blocked-users-list";
import { ProfileSettingsForm } from "@/components/settings/profile-settings-form";
import { AppearanceSettings } from "@/components/settings/appearance-settings";
import { BlockUserButton } from "@/components/settings/block-user-button";
import { PresenceHeartbeat } from "@/components/presence/presence-heartbeat";
import { ThemeProvider } from "@/components/theme-provider";
import { DEFAULT_NOTIFICATION_PREFS } from "@/lib/notification-prefs";
import type { CurrentUser, SessionInfo } from "@/types/api";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

function withQueryClient(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

const DEFAULT_PRIVACY: CurrentUser["privacy"] = {
  findByPhone: "everyone",
  findByUsername: "everyone",
  whoCanMessage: "friends",
  whoCanSeeLastSeen: "everyone",
  whoCanSeeStatus: "friends",
};

afterEach(() => {
  vi.unstubAllGlobals();
  push.mockReset();
});

describe("PrivacySettingsForm", () => {
  it("shows the four enforced settings with the current values, and reports each change on its own", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<PrivacySettingsForm privacy={DEFAULT_PRIVACY} onChange={onChange} />);

    expect(screen.getAllByRole("group")).toHaveLength(4);
    expect(screen.queryByText(/username/i)).not.toBeInTheDocument();
    const messaging = screen.getByRole("group", { name: "Who can message and call me" });
    expect(within(messaging).getByRole("radio", { name: /Friends only/ })).toBeChecked();
    expect(within(screen.getByRole("group", { name: /Default audience/ })).getByRole("radio", { name: "Friends" })).toBeChecked();

    await user.click(within(messaging).getByRole("radio", { name: "Everyone" }));
    expect(onChange).toHaveBeenLastCalledWith({ whoCanMessage: "everyone" });
    await user.click(within(screen.getByRole("group", { name: /online and last seen/ })).getByRole("radio", { name: /Nobody/ }));
    expect(onChange).toHaveBeenLastCalledWith({ whoCanSeeLastSeen: "nobody" });
    await user.click(within(screen.getByRole("group", { name: /phone number/ })).getByRole("radio", { name: "Nobody" }));
    expect(onChange).toHaveBeenLastCalledWith({ findByPhone: "nobody" });
    await user.click(within(screen.getByRole("group", { name: /Default audience/ })).getByRole("radio", { name: /Followers/ }));
    expect(onChange).toHaveBeenLastCalledWith({ whoCanSeeStatus: "everyone" });
  });

  it("older stored values show as the option the server treats them as", () => {
    render(<PrivacySettingsForm privacy={{ ...DEFAULT_PRIVACY, whoCanSeeLastSeen: "contacts", whoCanSeeStatus: "custom" }} onChange={vi.fn()} />);
    expect(within(screen.getByRole("group", { name: /online and last seen/ })).getByRole("radio", { name: /Friends and people/ })).toBeChecked();
    expect(within(screen.getByRole("group", { name: /Default audience/ })).getByRole("radio", { name: "Friends" })).toBeChecked();
  });
});

describe("NotificationPrefsForm", () => {
  it("one switch per type; flipping one sends just that change", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<NotificationPrefsForm prefs={{ ...DEFAULT_NOTIFICATION_PREFS, calls: false }} onChange={onChange} />);
    const switches = screen.getAllByRole("switch");
    // Phase C-2 added "Communities".
    expect(switches).toHaveLength(6);
    expect(screen.getByRole("switch", { name: "Communities" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("switch", { name: "Missed calls" })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("switch", { name: "Reactions" })).toHaveAttribute("aria-checked", "true");

    await user.click(screen.getByRole("switch", { name: "Channel likes and comments" }));
    expect(onChange).toHaveBeenCalledWith({ channel: false });
    await user.click(screen.getByRole("switch", { name: "Missed calls" }));
    expect(onChange).toHaveBeenCalledWith({ calls: true });
  });
});

describe("SessionsList", () => {
  const session = (overrides: Partial<SessionInfo>): SessionInfo => ({
    sessionId: "s1",
    label: "Chrome on Windows",
    browser: "Chrome",
    os: "Windows",
    deviceType: "desktop",
    createdAt: new Date().toISOString(),
    lastActiveAt: new Date().toISOString(),
    current: false,
    ...overrides,
  });

  it("marks this device, offers Log out only for the others, and Log out all other devices", async () => {
    const user = userEvent.setup();
    const onRevoke = vi.fn();
    const onRevokeOthers = vi.fn();
    render(
      <SessionsList
        sessions={[session({ sessionId: "me", current: true }), session({ sessionId: "phone", label: "Safari on iOS", deviceType: "mobile" })]}
        onRevoke={onRevoke}
        onRevokeOthers={onRevokeOthers}
      />
    );
    expect(screen.getByText("This device")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Log out Chrome on Windows" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Log out Safari on iOS" }));
    expect(onRevoke).toHaveBeenCalledWith("phone");
    await user.click(screen.getByRole("button", { name: "Log out all other devices" }));
    expect(onRevokeOthers).toHaveBeenCalled();
  });

  it("only this device: no log-out actions", () => {
    render(<SessionsList sessions={[session({ current: true })]} onRevoke={vi.fn()} onRevokeOthers={vi.fn()} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText(/not signed in anywhere else/)).toBeInTheDocument();
  });
});

describe("BlockedUsersList", () => {
  it("lists blocked people with Unblock; says so when there are none", async () => {
    const user = userEvent.setup();
    const onUnblock = vi.fn();
    const { rerender } = render(
      <BlockedUsersList users={[{ userId: "u1", name: "Sam", username: "sam", avatarUrl: null, blockedAt: new Date().toISOString() }]} onUnblock={onUnblock} />
    );
    await user.click(screen.getByRole("button", { name: "Unblock Sam" }));
    expect(onUnblock).toHaveBeenCalledWith("u1");
    rerender(<BlockedUsersList users={[]} onUnblock={onUnblock} />);
    expect(screen.getByText(/haven't blocked anyone/)).toBeInTheDocument();
  });
});

describe("ProfileSettingsForm", () => {
  it("Save is enabled only after a change, and sends trimmed values", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<ProfileSettingsForm idPrefix="p" nameLabel="Display name" initialName="Ann" initialBio="" onSave={onSave} />);
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText("Bio"), "  Hello there  ");
    await user.clear(screen.getByLabelText("Display name"));
    await user.type(screen.getByLabelText("Display name"), " Ann B ");
    await user.click(save);
    expect(onSave).toHaveBeenCalledWith({ name: "Ann B", bio: "Hello there" });
  });

  it("an empty name can't be saved", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<ProfileSettingsForm idPrefix="p" nameLabel="Display name" initialName="Ann" initialBio="" onSave={onSave} />);
    await user.clear(screen.getByLabelText("Display name"));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });
});

describe("AppearanceSettings", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.classList.remove("dark");
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  });

  // D-1: dark is the default for a browser that never chose (DESIGN_SPEC.md section 2); before D-1 it was System.
  it("Dark by default; System, Light and Dark are applied at once and remembered in this browser", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <AppearanceSettings />
      </ThemeProvider>
    );
    await waitFor(() => expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked());
    expect(document.documentElement).toHaveClass("dark");

    await user.click(screen.getByRole("radio", { name: "Light" }));
    expect(document.documentElement).not.toHaveClass("dark");
    expect(window.localStorage.getItem("beryl-theme")).toBe("light");

    // The stubbed device prefers light.
    await user.click(screen.getByRole("radio", { name: /System/ }));
    expect(document.documentElement).not.toHaveClass("dark");
    expect(window.localStorage.getItem("beryl-theme")).toBe("system");

    await user.click(screen.getByRole("radio", { name: "Dark" }));
    expect(document.documentElement).toHaveClass("dark");
    expect(window.localStorage.getItem("beryl-theme")).toBe("dark");
  });

  it("turns glass and grain off and on, and remembers it in this browser", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <AppearanceSettings />
      </ThemeProvider>
    );
    const toggle = await screen.findByRole("switch", { name: "Glass and grain" });
    expect(toggle).toHaveAttribute("aria-checked", "true");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(document.documentElement.dataset.effects).toBe("off");
    expect(window.localStorage.getItem("beryl-effects")).toBe("off");

    await user.click(toggle);
    expect(document.documentElement.dataset.effects).toBeUndefined();
    expect(window.localStorage.getItem("beryl-effects")).toBe("on");
  });
});

describe("BlockUserButton", () => {
  it("asks to confirm, blocks, then goes to the blocked list", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ isBlocked: true }) });
    vi.stubGlobal("fetch", fetchMock);
    withQueryClient(<BlockUserButton userId="u-sam" name="Sam" />);

    await user.click(screen.getByRole("button", { name: /Block/ }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText(/Block Sam\?/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Block" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/settings/blocked"));
    expect(fetchMock).toHaveBeenCalledWith("/api/users/u-sam/block", expect.objectContaining({ method: "POST" }));
  });

  it("Cancel backs out without blocking", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    withQueryClient(<BlockUserButton userId="u-sam" name="Sam" />);
    await user.click(screen.getByRole("button", { name: /Block/ }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: /Block/ })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("a signed-out device", () => {
  it("goes to the login page when the heartbeat is refused (session revoked)", async () => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401 }));
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, assign } });
    try {
      render(<PresenceHeartbeat />);
      await waitFor(() => expect(assign).toHaveBeenCalledWith("/login"));
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: original });
    }
  });
});
