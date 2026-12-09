import { cn } from "@/lib/utils";

/**
 * Phase S-1: BitKorra's note on every page (the landing page, sign-in and the
 * app). Phase UI: the teal test-network note from the wallet design, flat, with
 * a dot and the words (never colour alone).
 */
export function TestNetworkBanner({ className }: { className?: string }) {
  return (
    <p
      role="note"
      className={cn(
        "mx-4 mt-3 flex items-start gap-2.5 rounded-md border border-accent/25 bg-accent/8 px-3.5 py-2 text-xs leading-relaxed text-light lg:mx-6",
        className
      )}
    >
      <span aria-hidden="true" className="mt-[5px] h-[7px] w-[7px] shrink-0 rounded-full bg-accent" />
      <span>Test networks only. No real money: coins here have no value.</span>
    </p>
  );
}
