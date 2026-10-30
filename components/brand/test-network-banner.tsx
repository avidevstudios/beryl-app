import { cn } from "@/lib/utils";

/**
 * Phase S-1: BitKorra's banner on every page (the landing page, sign-in and
 * the app). A plain strip, no glass: it's a money notice. Says it in a word,
 * not with color alone.
 */
export function TestNetworkBanner({ className }: { className?: string }) {
  return (
    <p role="note" className={cn("border-b-hairline border-border bg-surface px-gutter py-2 text-center text-xs font-medium text-text", className)}>
      Test networks only. No real money: coins here have no value.
    </p>
  );
}
