import { ReviewList, ReviewRow } from "@/components/beryva/send/parts";
import { formatUnitsDown } from "@/lib/beryva/creator/amounts";
import { NEVER_RELEASE_EARLY } from "@/lib/beryva/p2p/config";
import type { P2pIntent } from "@/lib/beryva/keys/sign";
import type { SendView } from "@/types/beryva";

/**
 * Phase I-8: a P2P escrow step on the confirm key page, shown from the intent
 * the page has just matched against the transaction's bytes. No outside
 * images on key pages.
 */
export const P2P_WARNING = {
  approve: "This allows the escrow to take exactly this much test USDC for this order. Nothing moves now.",
  fund: "The crypto leaves your wallet and is locked in the escrow until you release it, the buyer cancels, or the payment window ends without payment.",
  mark_paid: "Only mark it paid after you've really paid. Once marked, the seller can't take the crypto back without a dispute.",
  dispute: "BitKorra will review the order and decide. Only the arbiter can then settle it.",
  release: `${NEVER_RELEASE_EARLY} Releasing can't be undone.`,
  refund: "The crypto comes back to your wallet.",
  cancel: "The crypto goes back to the seller. Only cancel if you haven't paid.",
} as const;

const TITLE: Record<keyof typeof P2P_WARNING, string> = {
  approve: "Allow the escrow to use",
  fund: "Lock in escrow",
  mark_paid: "Mark the order paid",
  dispute: "Open a dispute",
  release: "Release to the buyer",
  refund: "Take back from escrow",
  cancel: "Cancel the order",
};

export function P2pRows({ p2p, send, feeText }: { p2p: P2pIntent; send: SendView; feeText: string }) {
  const i = p2p.intent as Record<string, unknown> & { action: keyof typeof P2P_WARNING };
  const asset = (i.asset as "SOL" | "ETH" | "USDC" | undefined) ?? (i.action === "approve" ? "USDC" : null);
  const network = p2p.chain === "solana" ? "Solana devnet" : "Ethereum Sepolia";
  return (
    <ReviewList>
      <ReviewRow label="Step" large>
        {TITLE[i.action]}
      </ReviewRow>
      {(i.action === "fund" || i.action === "approve") && asset && (
        <ReviewRow label="Amount">
          {formatUnitsDown(BigInt(String(i.amount ?? "0")), asset, 9)} {asset}
        </ReviewRow>
      )}
      {i.action === "fund" && (
        <>
          <ReviewRow label="Buyer's wallet">
            <code className="break-all font-mono text-sm">{String(i.buyer)}</code>
          </ReviewRow>
          <ReviewRow label="Payment window ends">{new Date(Number(i.deadline) * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</ReviewRow>
        </>
      )}
      {i.action === "release" && "buyer" in i && (
        <ReviewRow label="To the buyer's wallet">
          <code className="break-all font-mono text-sm">{String(i.buyer)}</code>
        </ReviewRow>
      )}
      <ReviewRow label="Escrow">
        <code className="break-all font-mono text-sm">{send.to}</code>
      </ReviewRow>
      <ReviewRow label="From">
        <span className="flex flex-col gap-1">
          <span>Your BitKorra wallet</span>
          <code className="break-all font-mono text-sm">{send.from}</code>
        </span>
      </ReviewRow>
      <ReviewRow label="Network">{network}</ReviewRow>
      <ReviewRow label="Network fee">Up to {feeText}</ReviewRow>
    </ReviewList>
  );
}
