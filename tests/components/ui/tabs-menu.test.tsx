import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TabPanel, Tabs } from "@/components/ui/tabs";
import { Menu, type MenuEntry } from "@/components/ui/menu";

type F = "all" | "unread" | "groups" | "muted";

function TabsHarness({ withPanels = false }: { withPanels?: boolean }) {
  const [value, setValue] = useState<F>("all");
  return (
    <>
      <button type="button">Before</button>
      <Tabs
        label="Filter chats"
        idBase={withPanels ? "chats" : undefined}
        value={value}
        onChange={setValue}
        items={[
          { value: "all", label: "All" },
          { value: "unread", label: "Unread" },
          { value: "muted", label: "Muted", disabled: true },
          { value: "groups", label: "Groups" },
        ]}
      />
      {withPanels && (
        <TabPanel idBase="chats" value={value}>
          Showing {value}
        </TabPanel>
      )}
    </>
  );
}

describe("Tabs", () => {
  it("is one tab stop; arrows move and select, skipping disabled tabs; Home and End jump", async () => {
    const user = userEvent.setup();
    render(<TabsHarness />);
    await user.tab();
    await user.tab();
    const all = screen.getByRole("tab", { name: "All" });
    expect(all).toHaveFocus();
    expect(all).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Unread" })).toHaveAttribute("tabindex", "-1");

    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Unread" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "Unread" })).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{ArrowRight}"); // Muted is disabled
    expect(screen.getByRole("tab", { name: "Groups" })).toHaveFocus();
    await user.keyboard("{ArrowRight}"); // wraps
    expect(screen.getByRole("tab", { name: "All" })).toHaveFocus();
    await user.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "Groups" })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Home}");
    expect(screen.getByRole("tab", { name: "All" })).toHaveAttribute("aria-selected", "true");
  });

  it("selects on click; the selected chip is the pale filled chip (Phase UI)", async () => {
    const user = userEvent.setup();
    render(<TabsHarness />);
    await user.click(screen.getByRole("tab", { name: "Groups" }));
    const groups = screen.getByRole("tab", { name: "Groups" });
    expect(groups).toHaveAttribute("aria-selected", "true");
    expect(groups).toHaveClass("bg-light", "text-on-accent", "tap-target");
    expect(screen.getByRole("tablist", { name: "Filter chats" })).toBeInTheDocument();
  });

  it("wires tabs to their panel when panels are used", async () => {
    const user = userEvent.setup();
    render(<TabsHarness withPanels />);
    await user.click(screen.getByRole("tab", { name: "Unread" }));
    const panel = screen.getByRole("tabpanel", { name: "Unread" });
    expect(panel).toHaveTextContent("Showing unread");
    expect(screen.getByRole("tab", { name: "Unread" })).toHaveAttribute("aria-controls", panel.id);
  });
});

function MenuHarness({ onProfile = vi.fn(), onDelete = vi.fn(), onDark = vi.fn() }) {
  const entries: MenuEntry[] = [
    { label: "Your profile", onSelect: onProfile },
    { label: "Archived", disabled: true, onSelect: vi.fn() },
    { type: "separator" },
    { type: "label", label: "Theme" },
    { type: "radio", label: "Dark", checked: true, onSelect: onDark },
    { label: "Delete group", tone: "danger", onSelect: onDelete },
  ];
  return (
    <>
      <Menu label="Your account" entries={entries} trigger={(props) => <button type="button" {...props}>Account</button>} />
      <button type="button">Outside</button>
    </>
  );
}

describe("Menu", () => {
  it("opens with Enter on the first item, moves with arrows (skipping disabled), and Escape returns focus", async () => {
    const user = userEvent.setup();
    render(<MenuHarness />);
    await user.tab();
    const trigger = screen.getByRole("button", { name: "Account" });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await user.keyboard("{Enter}");
    expect(screen.getByRole("menu", { name: "Your account" })).toBeInTheDocument();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("menuitem", { name: "Your profile" })).toHaveFocus();

    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitemradio", { name: "Dark" })).toHaveFocus();
    expect(screen.getByRole("menuitemradio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Delete group" })).toHaveFocus();
    await user.keyboard("{ArrowDown}"); // wraps
    expect(screen.getByRole("menuitem", { name: "Your profile" })).toHaveFocus();
    await user.keyboard("{End}");
    expect(screen.getByRole("menuitem", { name: "Delete group" })).toHaveFocus();
    await user.keyboard("{Home}");
    expect(screen.getByRole("menuitem", { name: "Your profile" })).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("Arrow Up on the trigger opens on the last item", async () => {
    const user = userEvent.setup();
    render(<MenuHarness />);
    await user.tab();
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("menuitem", { name: "Delete group" })).toHaveFocus();
  });

  it("choosing an item runs it, closes the menu and returns focus; disabled items do nothing", async () => {
    const user = userEvent.setup();
    const onProfile = vi.fn();
    render(<MenuHarness onProfile={onProfile} />);
    const trigger = screen.getByRole("button", { name: "Account" });
    await user.click(trigger);
    await user.click(screen.getByRole("menuitem", { name: "Archived" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    await user.click(screen.getByRole("menuitem", { name: "Your profile" }));
    expect(onProfile).toHaveBeenCalled();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("closes on an outside click and on Tab", async () => {
    const user = userEvent.setup();
    render(<MenuHarness />);
    await user.click(screen.getByRole("button", { name: "Account" }));
    await user.click(screen.getByRole("button", { name: "Outside" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Account" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await user.tab();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
