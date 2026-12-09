import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Field, Input, SearchField } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";

describe("Input and Field", () => {
  it("links the visible label, the hint and the input", () => {
    render(<Field label="Email address" hint="We send a 6-digit code.">{(props) => <Input {...props} />}</Field>);
    const input = screen.getByLabelText("Email address");
    expect(input).toHaveAccessibleDescription("We send a 6-digit code.");
    expect(input).not.toHaveAttribute("aria-invalid");
  });

  it("shows an error as an alert and marks the input invalid", () => {
    render(<Field label="Code" error="That code is wrong. Check it and try again.">{(props) => <Input {...props} />}</Field>);
    const input = screen.getByLabelText("Code");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("That code is wrong.");
    expect(input).toHaveAccessibleDescription("That code is wrong. Check it and try again.");
  });

  it("takes typing and focus; disabled inputs are skipped", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Input aria-label="Off" disabled />
        <Input aria-label="Name" />
      </>
    );
    await user.tab();
    const name = screen.getByLabelText("Name");
    expect(name).toHaveFocus();
    await user.keyboard("Ada");
    expect(name).toHaveValue("Ada");
  });

  it("mono inputs use the monospace stack (addresses, hashes)", () => {
    render(<Input aria-label="Address" mono />);
    expect(screen.getByLabelText("Address")).toHaveClass("font-mono");
  });

  it("SearchField is a labelled 46 px round search box (Phase UI)", () => {
    render(<SearchField label="Search chats" />);
    const box = screen.getByRole("searchbox", { name: "Search chats" });
    expect(box).toHaveAttribute("placeholder", "Search chats");
    expect(box).toHaveClass("h-[46px]", "rounded-full");
  });
});

describe("Switch", () => {
  function Harness({ disabled = false, onChange = vi.fn() }: { disabled?: boolean; onChange?: (v: boolean) => void }) {
    const [on, setOn] = useState(false);
    return (
      <Switch
        label="Reactions"
        checked={on}
        disabled={disabled}
        onChange={(v) => {
          setOn(v);
          onChange(v);
        }}
      />
    );
  }

  it("toggles with a click and with Space and Enter", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const toggle = screen.getByRole("switch", { name: "Reactions" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await user.keyboard(" ");
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await user.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-checked", "true");
  });

  it("does nothing when disabled", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness disabled onChange={onChange} />);
    await user.click(screen.getByRole("switch", { name: "Reactions" }));
    expect(onChange).not.toHaveBeenCalled();
  });
});
