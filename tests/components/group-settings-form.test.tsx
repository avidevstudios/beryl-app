import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GroupSettingsForm } from "@/components/group/group-settings-form";
import type { GroupInfo } from "@/types/api";

const defaults: GroupInfo["permissions"] = {
  whoCanSendMessages: "all",
  whoCanChangeInfo: "admins",
  whoCanAddMembers: "all",
  approveNewMembers: false,
};

describe("GroupSettingsForm (Phase 8)", () => {
  it("shows the current policy for each setting", () => {
    render(<GroupSettingsForm permissions={defaults} onSave={() => {}} />);
    expect(screen.getByLabelText("Who can send messages: All members")).toBeChecked();
    expect(screen.getByLabelText("Who can change group info: Admins only")).toBeChecked();
    expect(screen.getByLabelText("Who can add members: All members")).toBeChecked();
    expect(screen.getByLabelText("Approve new members")).not.toBeChecked();
  });

  it("keeps Save disabled until something changes", () => {
    render(<GroupSettingsForm permissions={defaults} onSave={() => {}} />);
    expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();
  });

  it("saves the full updated permissions (admins-only messaging + approval flag)", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<GroupSettingsForm permissions={defaults} onSave={onSave} />);

    await user.click(screen.getByLabelText("Who can send messages: Admins only"));
    await user.click(screen.getByLabelText("Approve new members"));
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    expect(onSave).toHaveBeenCalledWith({
      whoCanSendMessages: "admins",
      whoCanChangeInfo: "admins",
      whoCanAddMembers: "all",
      approveNewMembers: true,
    });
  });

  it("disables Save while saving", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<GroupSettingsForm permissions={defaults} onSave={() => {}} />);
    await user.click(screen.getByLabelText("Who can add members: Admins only"));
    rerender(<GroupSettingsForm permissions={defaults} onSave={() => {}} isSaving />);
    expect(screen.getByRole("button", { name: /Save settings/ })).toBeDisabled();
  });
});
