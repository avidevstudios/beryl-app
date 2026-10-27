import { BadgeCheck } from "lucide-react";

/**
 * Phase W-1: a profile's name.beryl, shown only when the server checked
 * that it resolves on Solana devnet to one of that person's own wallets.
 */
export function VerifiedNameBadge({ name }: { name: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-sm font-medium text-text" title="Verified on Solana devnet">
      <BadgeCheck className="h-4 w-4 shrink-0 text-accent-text" aria-hidden="true" />
      {name}
      <span className="sr-only">, verified name</span>
    </span>
  );
}
