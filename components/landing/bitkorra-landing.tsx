import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { LogoTile } from "@/components/brand/logo";
import { TestNetworkBanner } from "@/components/brand/test-network-banner";
import { buttonVariants } from "@/components/ui/button";
import { onchainItems } from "@/lib/bitkorra-onchain";
import { cn } from "@/lib/utils";
import { TryDemoButton } from "@/components/demo/try-demo-button";
import { ConsentLine, LegalLinks } from "@/components/legal/legal-links";

/**
 * Phase S-1: BitKorra's public landing page. Plain words, the real
 * features, the real chains and the real contract addresses. Sign-in goes
 * wallet first: email codes can't reach everyone until BitKorra has its own
 * email domain (docs/DEPLOY.md). No glass, one orange button, sections that
 * don't repeat one layout (LEGAL_AND_LAUNCH_CHECKLIST.md Part 2).
 */

const FEATURES: { title: string; body: string }[] = [
  {
    title: "Keep it",
    body: "One 12-word recovery phrase holds your ETH, USDC, SOL and BTC. It's made in your browser and locked with your PIN or passkey. BitKorra's server can't open it.",
  },
  {
    title: "Send it",
    body: "To an address, a @username or a name like ada.korra. You see the fee and the total first, and every send needs your lock.",
  },
  {
    title: "Swap it",
    body: "ETH for test USDC and back on BitKorra Swap, our own pool on Sepolia, with a slippage limit you choose.",
  },
  {
    title: "Trade with people",
    body: "Buy or sell coins for naira with someone else. The seller's coins sit in an escrow contract until they release them, and a dispute goes to an arbiter.",
  },
  {
    title: "Naira",
    body: "A naira account number, transfers and bank payouts, through Monnify's sandbox. Identity checks and the coin desk are simulated for now.",
  },
  {
    title: "Get paid as a creator",
    body: "Tips and paid posts in SOL, ETH or USDC go straight to your wallet, settled from the contract's own events.",
  },
];

const CHAINS = [
  { network: "Ethereum Sepolia", coins: "ETH, test USDC", runs: "Swap, P2P escrow, tips, paid posts" },
  { network: "Solana devnet", coins: "SOL, devnet USDC", runs: "P2P escrow, names, tips, paid posts" },
  { network: "Bitcoin signet", coins: "BTC", runs: "Send and receive" },
];

export function BitKorraLanding({ contractsRepoUrl }: { contractsRepoUrl: string | null }) {
  const items = onchainItems();
  return (
    <div className="min-h-dvh bg-bg text-text">
      <TestNetworkBanner />
      <header className="mx-auto flex max-w-5xl items-center justify-between px-gutter py-5">
        <span className="flex items-center gap-3">
          <LogoTile size={36} />
          <span className="font-display text-xl font-medium">BitKorra</span>
        </span>
        <Link href="/login" className="rounded px-3 py-2 text-sm font-medium text-accent-text hover:underline">
          Sign in
        </Link>
      </header>

      <main className="mx-auto max-w-5xl px-gutter pb-20">
        <section className="grid gap-10 py-12 md:grid-cols-[3fr_2fr] md:py-20" aria-labelledby="hero-title">
          <div>
            <h1 id="hero-title" className="font-display text-[36px] font-medium leading-tight md:text-[52px]">
              A bank app for crypto that you fully control.
            </h1>
            <p className="mt-5 max-w-xl text-lg text-text-muted">
              Keep your crypto, send it to anyone, swap coins, and buy or sell for naira directly with other people, safely. Everything here runs on
              test networks, so you can try all of it without spending a kobo.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-start">
              <TryDemoButton />
              <Link href="/login?with=wallet" className={buttonVariants({ variant: "secondary", size: "lg" })}>
                Sign in with a wallet
              </Link>
            </div>
            <p className="mt-4 max-w-md text-sm text-text-muted">
              The demo opens a ready-made account in a few seconds: a wallet with test coins, a .korra name, past sends and a paid post to unlock.
              No wallet, email or PIN. It&apos;s deleted after 24 hours.
            </p>
            <p className="mt-2 max-w-md text-sm text-text-muted">
              To keep an account, sign in with MetaMask or any Ethereum wallet, Phantom or any Solana wallet, or{" "}
              <Link href="/login?with=email" className="font-medium text-accent-text hover:underline">
                an email code
              </Link>
              . Signing in costs nothing and moves nothing.
            </p>
            <ConsentLine action="opening a demo or making an account" className="mt-2 max-w-md" />
          </div>
          <aside className="self-start rounded-lg border-hairline border-border bg-surface p-5" aria-label="What test networks mean">
            <h2 className="font-display text-xl font-medium">Test networks only</h2>
            <p className="mt-2 text-sm text-text">
              The coins here come free from faucets and are worth nothing. Naira runs in a payment partner&apos;s sandbox. Nothing on BitKorra
              touches real money yet.
            </p>
            <p className="mt-3 text-sm text-text-muted">
              Real money waits for licensed partners, a legal review and independent security audits.
            </p>
          </aside>
        </section>

        <section className="border-t-hairline border-border py-12" aria-labelledby="features-title">
          <h2 id="features-title" className="font-display text-2xl font-medium">
            What you can do
          </h2>
          <dl className="mt-6 grid gap-x-12 gap-y-6 md:grid-cols-2">
            {FEATURES.map((f) => (
              <div key={f.title} className="border-l-2 border-accent pl-4">
                <dt className="font-medium text-text">{f.title}</dt>
                <dd className="mt-1 text-sm text-text-muted">{f.body}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="border-t-hairline border-border py-12" aria-labelledby="chains-title">
          <h2 id="chains-title" className="font-display text-2xl font-medium">
            The chains
          </h2>
          <div className="mt-6 overflow-x-auto">
            <table className="w-full min-w-[480px] text-left text-sm">
              <thead className="text-text-muted">
                <tr>
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Network
                  </th>
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Coins
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    What runs there
                  </th>
                </tr>
              </thead>
              <tbody>
                {CHAINS.map((c) => (
                  <tr key={c.network} className="border-t-hairline border-border">
                    <th scope="row" className="py-3 pr-4 font-medium text-text">
                      {c.network}
                    </th>
                    <td className="py-3 pr-4">{c.coins}</td>
                    <td className="py-3 text-text-muted">{c.runs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="border-t-hairline border-border py-12" aria-labelledby="code-title">
          <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
            <div>
              <h2 id="code-title" className="font-display text-2xl font-medium">
                Read the contracts
              </h2>
              <p className="mt-2 max-w-xl text-sm text-text-muted">
                Rust on Solana and Solidity on Ethereum, with their tests, deployed and verified. Every address below opens in a block explorer.
              </p>
            </div>
            {contractsRepoUrl && (
              <a href={contractsRepoUrl} className="inline-flex items-center gap-1 text-sm font-medium text-accent-text hover:underline" rel="noopener noreferrer">
                The source on GitHub <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </a>
            )}
          </div>
          <ul className="mt-6 divide-y divide-border border-y-hairline border-border">
            {items.map((i) => (
              <li key={`${i.chain}-${i.name}`} className="grid gap-1 py-3 md:grid-cols-[200px_1fr_auto] md:items-center md:gap-4">
                <span className="font-medium">
                  {i.name}
                  <span className="block text-xs font-normal text-text-muted">
                    {i.language}, {i.chain === "solana" ? "Solana devnet" : "Sepolia"}
                  </span>
                </span>
                <span className="text-sm text-text-muted">{i.what}</span>
                <a
                  href={i.url}
                  rel="noopener noreferrer"
                  className={cn("font-mono text-xs text-accent-text hover:underline")}
                  aria-label={`${i.name} on the ${i.chain === "solana" ? "Solana" : "Etherscan"} explorer`}
                >
                  {i.address.slice(0, 6)}…{i.address.slice(-4)}
                </a>
              </li>
            ))}
          </ul>
        </section>
      </main>

      <footer className="border-t-hairline border-border">
        <div className="mx-auto flex max-w-5xl flex-col gap-2 px-gutter py-6 text-sm text-text-muted sm:flex-row sm:justify-between">
          <span>BitKorra. Test networks only, no real money.</span>
          <LegalLinks />
          <Link href="/login" className="hover:text-text">
            Sign in
          </Link>
        </div>
      </footer>
    </div>
  );
}
