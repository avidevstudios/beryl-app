import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GroupMemberListItem } from "@/components/group/group-member-list-item";
import type { GroupMember } from "@/types/api";

const baseMember: GroupMember = {
  userId: "507f1f77bcf86cd799439011",
  name: "Jordan Rivera",
  username: "jordan",
  avatarUrl: null,
  role: "member",
  isSelf: false,
  joinedAt: new Date().toISOString(),
};

describe("GroupMemberListItem", () => {
  it("shows an admin badge for an admin row", () => {
    render(<GroupMemberListItem member={{ ...baseMember, role: "admin" }} viewerIsAdmin={false} />);
    expect(screen.getByText("Admin")).toBeInTheDocument();
  });

  it("shows no admin badge for a plain member", () => {
    render(<GroupMemberListItem member={baseMember} viewerIsAdmin={false} />);
    expect(screen.queryByText("Admin")).not.toBeInTheDocument();
  });

  it("hides manage actions when the viewer isn't an admin", () => {
    render(<GroupMemberListItem member={baseMember} viewerIsAdmin={false} />);
    expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Make admin" })).not.toBeInTheDocument();
  });

  it("hides manage actions on the viewer's own row even if they're an admin", () => {
    render(<GroupMemberListItem member={{ ...baseMember, isSelf: true }} viewerIsAdmin />);
    expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
  });

  it("shows 'Make admin' for a plain member and 'Remove admin' for an admin, when the viewer is an admin", () => {
    const { rerender } = render(<GroupMemberListItem member={baseMember} viewerIsAdmin />);
    expect(screen.getByRole("button", { name: "Make admin" })).toBeInTheDocument();

    rerender(<GroupMemberListItem member={{ ...baseMember, role: "admin" }} viewerIsAdmin />);
    expect(screen.getByRole("button", { name: "Remove admin" })).toBeInTheDocument();
  });

  it("calls onRemove with the member's userId when Remove is clicked", async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    render(<GroupMemberListItem member={baseMember} viewerIsAdmin onRemove={onRemove} />);

    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(onRemove).toHaveBeenCalledWith("507f1f77bcf86cd799439011");
  });
});
