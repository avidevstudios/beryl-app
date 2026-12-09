import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { BitKorraLanding } from "@/components/landing/bitkorra-landing";
import { CONTRACTS_REPO_URL, onchainItems } from "@/lib/bitkorra-onchain";

// Phase S-1: BitKorra's public landing page.

const BANNED = ["elevate", "unleash", "seamless", "revolutionize", "supercharge", "empower", "game-changer", "cutting-edge"];

describe("BitKorra landing page", () => {
  it("says what it is in plain words, and that it's test networks only", () => {
    render(<BitKorraLanding contractsRepoUrl="https://github.com/someone/bitkorra-contracts" />);
    // Phase UI: the Landing design's headline.
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Your crypto.In your hands.");
    expect(screen.getAllByText(/Test networks only/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("note")).toHaveTextContent("No real money");
  });

  it("puts the demo first, then wallet sign-in, and keeps email as the other way in", () => {
    render(<BitKorraLanding contractsRepoUrl={null} />);
    // Phase DEMO: the one orange button opens a demo account; signing in comes next.
    expect(screen.getByRole("button", { name: "Try the demo" })).toBeInTheDocument();
    const wallet = screen.getByRole("link", { name: "Sign in with a wallet" });
    expect(wallet).toHaveAttribute("href", "/login?with=wallet");
    expect(screen.getByRole("link", { name: "an email code" })).toHaveAttribute("href", "/login?with=email");
    expect(screen.getAllByRole("link", { name: "Sign in" })[0]).toHaveAttribute("href", "/login");
    expect(screen.getByText(/deleted after 24 hours/)).toBeInTheDocument();
  });

  it("lists the chains and every deployed contract with an explorer link", () => {
    render(<BitKorraLanding contractsRepoUrl={null} />);
    const table = screen.getByRole("table");
    for (const network of ["Ethereum Sepolia", "Solana devnet", "Bitcoin signet"]) expect(within(table).getByText(network)).toBeInTheDocument();
    const items = onchainItems();
    expect(items.length).toBeGreaterThanOrEqual(6);
    for (const i of items) {
      const link = screen.getByRole("link", { name: new RegExp(`^${i.name} on the`) });
      expect(link.getAttribute("href")).toBe(i.url);
      expect(i.url).toMatch(i.chain === "solana" ? /^https:\/\/explorer\.solana\.com\/address\/.+\?cluster=devnet$/ : /^https:\/\/sepolia\.etherscan\.io\/address\/0x[0-9a-fA-F]{40}$/);
    }
  });

  it("the public contracts repo is the owner's GitHub repository", () => {
    expect(CONTRACTS_REPO_URL).toBe("https://github.com/avidevstudios/bitkorra-contracts");
  });

  it("links the public contracts repo only when it's set", () => {
    const { unmount } = render(<BitKorraLanding contractsRepoUrl="https://github.com/someone/bitkorra-contracts" />);
    expect(screen.getByRole("link", { name: /The source on GitHub/ })).toHaveAttribute("href", "https://github.com/someone/bitkorra-contracts");
    unmount();
    render(<BitKorraLanding contractsRepoUrl={null} />);
    expect(screen.queryByRole("link", { name: /The source on GitHub/ })).toBeNull();
  });

  it("follows the copy rules: no em dashes, none of the banned words", () => {
    const { container } = render(<BitKorraLanding contractsRepoUrl={null} />);
    const text = container.textContent ?? "";
    expect(text).not.toContain("—");
    for (const word of BANNED) expect(text.toLowerCase()).not.toContain(word);
  });
});
