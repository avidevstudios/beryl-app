import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Plus } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";

describe("Button", () => {
  it("renders the label and uses the spec's primary tokens (orange fill, dark text, 44 px)", () => {
    render(<Button>Send code</Button>);
    const button = screen.getByRole("button", { name: "Send code" });
    expect(button).toHaveClass("bg-accent", "text-on-accent", "h-11");
  });

  it("is reachable with Tab and activates with Enter and Space", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);
    await user.tab();
    expect(screen.getByRole("button", { name: "Save" })).toHaveFocus();
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("disabled: not clickable and skipped by Tab", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <>
        <Button disabled onClick={onClick}>
          Save
        </Button>
        <Button>Next</Button>
      </>
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onClick).not.toHaveBeenCalled();
    await user.tab();
    expect(screen.getByRole("button", { name: "Next" })).toHaveFocus();
  });

  it("loading: shows the verb, is busy and blocks clicks", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button loading loadingText="Sending…" onClick={onClick}>
        Send
      </Button>
    );
    const button = screen.getByRole("button", { name: "Sending…" });
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toBeDisabled();
    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("destructive is a danger outline, never a red fill with white text", () => {
    const classes = buttonVariants({ variant: "destructive" });
    expect(classes).toContain("text-danger");
    expect(classes).toContain("border-danger");
    expect(classes).not.toContain("text-white");
  });

  it("small buttons keep a 44 px tap area", () => {
    expect(buttonVariants({ size: "sm" })).toContain("tap-target");
  });
});

describe("IconButton", () => {
  it("takes its accessible name from the required label", () => {
    render(<IconButton label="New group" icon={<Plus aria-hidden="true" />} />);
    const button = screen.getByRole("button", { name: "New group" });
    expect(button).toHaveAttribute("title", "New group");
    expect(button).toHaveAttribute("type", "button");
    expect(button).toHaveClass("h-11", "w-11");
  });

  it("focuses with Tab, activates with Enter, and does nothing when disabled", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const { rerender } = render(<IconButton label="Close" icon={<Plus aria-hidden="true" />} onClick={onClick} />);
    await user.tab();
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(<IconButton label="Close" icon={<Plus aria-hidden="true" />} onClick={onClick} disabled />);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
