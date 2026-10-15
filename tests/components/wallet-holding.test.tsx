import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { WalletHolding } from "@/components/beryva/wallet-holding";

describe("Wallet holding screen", () => {
  it("says the wallet is being set up and shows nothing else: no balances, no actions", () => {
    const { container } = render(<WalletHolding />);
    expect(screen.getByRole("heading", { level: 1, name: "Wallet" })).toBeInTheDocument();
    expect(screen.getByText("Your Beryva wallet is being set up. Check back soon.")).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(container.textContent).not.toMatch(/\d/);
  });
});
