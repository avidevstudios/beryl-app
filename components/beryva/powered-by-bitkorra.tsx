import { ArrowUpRight, Coins, Heart, Info, LockOpen, MessageCircle } from "lucide-react";
import { BitKorraMark, Wordmark } from "@/components/brand/logo";
import { MainTopBar } from "@/components/nav/main-top-bar";
import { NavRow } from "@/components/ui/nav-row";
import { SectionLabel } from "@/components/ui/top-bar";
import { buttonVariants } from "@/components/ui/button";
import { viaHandoff } from "@/lib/brand";
import { cn } from "@/lib/utils";

/**
 * Phase S-1: Beryl's Wallet tab. The money area moved to BitKorra, its own
 * app on its own site: the wallet's keys and its lock only ever live there,
 * so nothing that goes wrong in Beryl can reach them. This screen only
 * points the way; it shows no balances (those need the BitKorra lock).
 * Phase UI: the Beryl Wallet design (docs/design/new-ui/beryl/Wallet.html).
 */
export function PoweredByBitKorra() {
  return (
    <div className="mx-auto flex w-full max-w-lg flex-col px-gutter pb-6 pt-6">
      <MainTopBar title="Wallet" />

      <div className="mt-[18px] rounded-[24px] border border-border bg-surface p-[22px]">
        <div className="flex items-center gap-3">
          <BitKorraMark size={48} />
          <span>
            <span className="block text-xs text-text-muted">Powered by BitKorra</span>
            <Wordmark brand="bitkorra" className="text-xl font-extrabold" />
          </span>
        </div>
        <p className="mt-3.5 text-sm leading-relaxed text-text-2">
          Your money lives in BitKorra, a separate app with its own lock. Beryl never holds your keys or coins. Sign in there with the same email or
          wallet you use here.
        </p>
        <p className="mt-2 text-[13px] font-semibold text-light">Test networks only. Coins there have no real value.</p>
        <a href={viaHandoff("/wallet")} className={cn(buttonVariants({ variant: "primary", size: "lg" }), "mt-4 w-full")}>
          Open BitKorra <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
        </a>
      </div>

      <SectionLabel>What you can do from Beryl</SectionLabel>
      <div className="card-list">
        <NavRow icon={<MessageCircle />} title="Send crypto in a chat" subtitle="Tap + then Crypto in any chat" href="/chat" />
        <NavRow icon={<Heart />} title="Tip a creator" subtitle="From any post in Explore" href="/channels" />
        <NavRow icon={<LockOpen />} title="Unlock paid posts" subtitle="Pay once, keep access" href="/channels" />
        <NavRow icon={<Coins />} title="Make a paid post" subtitle="Set a price when you post" href="/channels" />
      </div>

      <p className="mt-3.5 flex items-start gap-2.5 text-xs leading-normal text-text-muted">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>Each payment opens BitKorra to confirm, then brings you back here.</span>
      </p>
    </div>
  );
}
