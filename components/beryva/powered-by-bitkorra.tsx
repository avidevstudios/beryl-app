import { ArrowUpRight } from "lucide-react";
import { BitKorraMark } from "@/components/brand/logo";
import { buttonVariants } from "@/components/ui/button";
import { bitkorraHref } from "@/lib/brand";
import { cn } from "@/lib/utils";

/**
 * Phase S-1: Beryl's Wallet tab. The money area moved to BitKorra, its own
 * app on its own site: the wallet's keys and its lock only ever live there,
 * so nothing that goes wrong in Beryl can reach them. This screen only
 * points the way; it shows no balances (those need the BitKorra lock).
 */
export function PoweredByBitKorra() {
  return (
    <div className="mx-auto flex max-w-[576px] flex-col gap-6 px-gutter py-10 lg:px-14">
      <div className="flex items-center gap-3">
        <BitKorraMark size={44} />
        <div>
          <h1 className="text-title text-text">Wallet</h1>
          <p className="text-sm text-text-muted">Powered by BitKorra</p>
        </div>
      </div>
      <div className="flex flex-col gap-3 rounded-lg border-hairline border-border bg-surface p-5">
        <p className="text-text">
          Your wallet lives in BitKorra, Beryl&apos;s money app. Keep your crypto, send it, swap coins, and buy or sell for naira with other people.
        </p>
        <p className="text-sm text-text-muted">
          It opens on its own site with its own lock, so nothing in Beryl can move your money. Sign in there with the same email or wallet you use
          here. Tips, paid posts and crypto in chats open BitKorra too, then bring you back.
        </p>
        <p className="text-sm font-medium text-text">Test networks only. Coins there have no real value.</p>
      </div>
      <a href={bitkorraHref("/wallet", "beryl")} className={cn(buttonVariants({ variant: "primary", size: "lg" }), "self-start")}>
        Open BitKorra <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
      </a>
    </div>
  );
}
