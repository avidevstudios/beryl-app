import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SearchBar } from "@/components/search/search-bar";

describe("SearchBar", () => {
  it("calls onQueryChange with kind 'phone' for a valid phone number, after debounce", async () => {
    const user = userEvent.setup();
    const onQueryChange = vi.fn();
    render(<SearchBar onQueryChange={onQueryChange} />);

    const input = screen.getByLabelText("Search by username or phone number");
    await user.type(input, "+15551234567");

    await waitFor(() => {
      expect(onQueryChange).toHaveBeenCalledWith("+15551234567", "phone");
    });
  });

  it("calls onQueryChange with kind 'username' for a valid username", async () => {
    const user = userEvent.setup();
    const onQueryChange = vi.fn();
    render(<SearchBar onQueryChange={onQueryChange} />);

    const input = screen.getByLabelText("Search by username or phone number");
    await user.type(input, "sarah.daily");

    await waitFor(() => {
      expect(onQueryChange).toHaveBeenCalledWith("sarah.daily", "username");
    });
  });

  it("shows a phone icon hint for phone-shaped input and a username icon otherwise", async () => {
    const user = userEvent.setup();
    render(<SearchBar onQueryChange={() => {}} />);
    const input = screen.getByLabelText("Search by username or phone number");

    await user.type(input, "+15551234567");
    expect(screen.getByTitle("phone")).toBeInTheDocument();

    await user.clear(input);
    await user.type(input, "sarah.daily");
    expect(screen.getByTitle("username")).toBeInTheDocument();
  });
});
