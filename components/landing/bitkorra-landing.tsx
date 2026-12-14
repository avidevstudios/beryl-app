import Link from "next/link";
import { ArrowLeftRight, ArrowUpRight, ShieldCheck } from "lucide-react";
import { LogoTile, Wordmark } from "@/components/brand/logo";
import { TestNetworkBanner } from "@/components/brand/test-network-banner";
import { buttonVariants } from "@/components/ui/button";
import { onchainItems } from "@/lib/bitkorra-onchain";
import { cn } from "@/lib/utils";
import { TryDemoButton } from "@/components/demo/try-demo-button";
import { ConsentLine, LegalLinks } from "@/components/legal/legal-links";
import { LEGAL_COPYRIGHT } from "@/lib/legal/documents";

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

const HERO_POINTS = [
  { icon: ArrowUpRight, text: "Send to an address or a name" },
  { icon: ArrowLeftRight, text: "Swap ETH, USDC and SOL" },
  { icon: ShieldCheck, text: "P2P trades held in escrow" },
];

/**
 * Phase UI: the Landing design (docs/design/new-ui/bitkorra/Landing.html) for
 * the first screen: the word mark, the kicker and teal bar, the headline, three
 * points, then Try the demo and Sign in with a wallet. The features, chains and
 * contracts follow below it.
 */
export function BitKorraLanding({ contractsRepoUrl }: { contractsRepoUrl: string | null }) {
  const items = onchainItems();
  return (
    <div className="min-h-dvh bg-bg text-text">
      <TestNetworkBanner />
      <header className="mx-auto flex max-w-5xl items-center justify-between px-[26px] pt-7 lg:px-gutter">
        <span className="flex items-center gap-2.5">
          <LogoTile size={36} />
          <Wordmark />
        </span>
        <Link href="/login" className="flex min-h-tap items-center rounded-full px-3 text-sm font-semibold text-accent-text hover:text-accent-hover">
          Sign in
        </Link>
      </header>

      <main className="mx-auto max-w-5xl px-[26px] pb-20 lg:px-gutter">
        <section className="grid gap-10 pb-12 pt-10 md:grid-cols-[3fr_2fr] md:pb-20 md:pt-16" aria-labelledby="hero-title">
          <div className="flex flex-col">
            <p className="text-[11px] tracking-[4px] text-light">NON-CUSTODIAL WALLET</p>
            <span aria-hidden="true" className="mb-5 mt-[18px] block h-1 w-14 rounded-sm bg-accent" />
            <h1 id="hero-title" className="text-[46px] font-extrabold leading-[1.04] tracking-[-1.6px] md:text-[60px]">
              Your crypto.
              <br />
              <span className="text-accent">In your hands.</span>
            </h1>
            <p className="mt-[18px] max-w-xl text-[15px] leading-[1.55] text-text-2">
              Your keys are made on your phone and nobody else holds them. Send, swap, tip creators and trade with people safely. Everything here
              runs on test networks, so you can try all of it without spending a kobo.
            </p>
            <ul className="mt-[30px] flex flex-col gap-2.5">
              {HERO_POINTS.map(({ icon: Icon, text }) => (
                <li key={text} className="flex items-center gap-3 text-sm">
                  <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-accent/12 text-accent">
                    <Icon className="h-4 w-4" />
                  </span>
                  {text}
                </li>
              ))}
            </ul>
            <div className="mt-9 flex max-w-md flex-col gap-2.5">
              <TryDemoButton className="w-full" />
              <Link href="/login?with=wallet" className={buttonVariants({ variant: "secondary", size: "lg", className: "w-full font-semibold" })}>
                Sign in with a wallet
              </Link>
              <p className="mt-1.5 text-center text-xs text-text-muted">Test networks only. No real money.</p>
            </div>
            <p className="mt-6 max-w-md text-[13px] leading-relaxed text-text-muted">
              The demo opens a ready-made account in a few seconds: a wallet with test coins, a .korra name, past sends and a paid post to unlock.
              No wallet, email or PIN. It&apos;s deleted after 24 hours.
            </p>
            <p className="mt-2 max-w-md text-[13px] leading-relaxed text-text-muted">
              To keep an account, sign in with MetaMask or any Ethereum wallet, Phantom or any Solana wallet, or{" "}
              <Link href="/login?with=email" className="font-semibold text-accent-text hover:text-accent-hover">
                an email code
              </Link>
              . Signing in costs nothing and moves nothing.
            </p>
            <ConsentLine action="opening a demo or making an account" className="mt-2 max-w-md" />
          </div>
          <aside className="self-start rounded-xl border border-border bg-surface p-5" aria-label="What test networks mean">
            <h2 className="text-section">Test networks only</h2>
            <p className="mt-2 text-sm leading-relaxed text-text-2">
              The coins here come free from faucets and are worth nothing. Naira runs in a payment partner&apos;s sandbox. Nothing on BitKorra
              touches real money yet.
            </p>
            <p className="mt-3 text-sm leading-relaxed text-text-muted">
              Real money waits for licensed partners, a legal review and independent security audits.
            </p>
          </aside>
        </section>

        <section className="border-t border-border py-12" aria-labelledby="features-title">
          <h2 id="features-title" className="text-[26px] font-extrabold tracking-[-0.6px]">
            What you can do
          </h2>
          <dl className="mt-6 grid gap-3 md:grid-cols-2">
            {FEATURES.map((f) => (
              <div key={f.title} className="rounded-xl border border-border bg-surface p-[18px]">
                <dt className="text-[15px] font-bold text-text">{f.title}</dt>
                <dd className="mt-1.5 text-sm leading-relaxed text-text-2">{f.body}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="border-t border-border py-12" aria-labelledby="chains-title">
          <h2 id="chains-title" className="text-[26px] font-extrabold tracking-[-0.6px]">
            The chains
          </h2>
          <div className="mt-6 overflow-x-auto rounded-xl border border-border bg-surface px-4">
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
                  <tr key={c.network} className="border-t border-border-row">
                    <th scope="row" className="py-3 pr-4 font-semibold text-text">
                      {c.network}
                    </th>
                    <td className="py-3 pr-4 text-text-2">{c.coins}</td>
                    <td className="py-3 text-text-muted">{c.runs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="border-t border-border py-12" aria-labelledby="code-title">
          <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
            <div>
              <h2 id="code-title" className="text-[26px] font-extrabold tracking-[-0.6px]">
                Read the contracts
              </h2>
              <p className="mt-2 max-w-xl text-sm text-text-muted">
                Rust on Solana and Solidity on Ethereum, with their tests, deployed and verified. Every address below opens in a block explorer.
              </p>
            </div>
            {contractsRepoUrl && (
              <a href={contractsRepoUrl} className="inline-flex min-h-tap items-center gap-1 text-sm font-semibold text-accent-text hover:text-accent-hover" rel="noopener noreferrer">
                The source on GitHub <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </a>
            )}
          </div>
          <ul className="card-list mt-6">
            {items.map((i) => (
              <li key={`${i.chain}-${i.name}`} className="grid gap-1 py-3 md:grid-cols-[200px_1fr_auto] md:items-center md:gap-4">
                <span className="font-semibold">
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

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-5xl flex-col gap-2 px-gutter py-6 text-sm text-text-muted sm:flex-row sm:justify-between">
          <div className="flex flex-col gap-1">
            <span>BitKorra. Test networks only, no real money.</span>
            <span>{LEGAL_COPYRIGHT}</span>
          </div>
          <LegalLinks />
          <Link href="/login" className="hover:text-text">
            Sign in
          </Link>
        </div>
      </footer>
    </div>
  );
}
