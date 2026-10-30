import { ReviewList, ReviewRow } from "@/components/beryva/send/parts";
import { formatUnitsDown } from "@/lib/beryva/creator/amounts";
import { assetLabel, type CreatorAsset } from "@/lib/beryva/creator/config";
import type { CreatorIntent } from "@/lib/beryva/keys/sign";
import type { SendView } from "@/types/beryva";

/**
 * Phase W-2: a creator step on the confirm key page, shown from the intent
 * the page has just matched against the transaction's bytes. Key pages
 * allow no outside images, so there are no avatars here.
 */
export const CREATOR_WARNING = {
  tip: "Tips go straight to the creator's wallet and can't be reversed.",
  buy: "Purchases go straight to the creator's wallet and can't be reversed. The post unlocks once the network confirms it.",
  approve: "This allows exactly this much test USDC for this one payment. Nothing moves now.",
  register: "Buyers' money goes straight to this wallet.",
  set_price: "New buyers pay the new price. People who bought keep access.",
  set_open: "People who bought keep access either way.",
} as const;

const TITLE: Record<keyof typeof CREATOR_WARNING, string> = {
  tip: "Tip",
  buy: "Unlock a paid post",
  approve: "Allow",
  register: "Put this post on sale",
  set_price: "New price",
  set_open: "Sales",
};

function Addr({ label, value }: { label: string; value: string }) {
  return (
    <span className="flex flex-col gap-1">
      <span>{label}</span>
      <code className="break-all font-mono text-sm">{value}</code>
    </span>
  );
}

export function CreatorRows({ creator, send, feeText }: { creator: CreatorIntent; send: SendView; feeText: string }) {
  const i = creator.intent as Record<string, unknown> & { action: keyof typeof CREATOR_WARNING };
  const chain = creator.chain;
  const asset = (i.asset as CreatorAsset | undefined) ?? (chain === "solana" ? "SOL" : "ETH");
  const amount = (v: unknown, a: CreatorAsset = asset) => (
    <>
      {formatUnitsDown(BigInt(String(v ?? "0")), a, 9)} <span className="text-base text-text-muted">{assetLabel(chain, a)}</span>
    </>
  );
  const network = chain === "solana" ? "Solana devnet" : "Ethereum Sepolia";
  return (
    <ReviewList>
      {i.action === "tip" && <ReviewRow label={TITLE.tip} large>{amount(i.amount)}</ReviewRow>}
      {i.action === "buy" && <ReviewRow label="You pay at most" large>{amount(i.maxPrice ?? i.price)}</ReviewRow>}
      {i.action === "approve" && <ReviewRow label={TITLE.approve} large>{amount(i.amount, "USDC")}</ReviewRow>}
      {(i.action === "register" || i.action === "set_price") && <ReviewRow label={i.action === "register" ? "Price" : TITLE.set_price} large>{amount(i.price)}</ReviewRow>}
      {i.action === "set_open" && <ReviewRow label={TITLE.set_open} large>{i.open ? "Open to new buyers" : "Closed to new buyers"}</ReviewRow>}
      {(i.action === "tip" || i.action === "buy") && (
        <ReviewRow label="Paid to">
          <span className="flex flex-col gap-1">
            {send.recipient && <span className="font-medium">{send.recipient.name}</span>}
            <span className="text-xs text-text-muted">The creator&apos;s wallet, directly. BitKorra never holds it.</span>
            <code className="break-all font-mono text-sm">{String(i.creator ?? send.to)}</code>
          </span>
        </ReviewRow>
      )}
      {i.action === "approve" && (
        <ReviewRow label="To be used by">
          <Addr label={i.spender === "tips" ? "BerylTips" : "BerylPaidPosts"} value={send.to} />
        </ReviewRow>
      )}
      {(i.action === "register" || i.action === "set_price" || i.action === "set_open") && (
        <ReviewRow label="On chain">
          <Addr label={chain === "solana" ? "Beryl Tips post account" : "BerylPaidPosts"} value={send.to} />
        </ReviewRow>
      )}
      <ReviewRow label="From">
        <Addr label="Your BitKorra wallet" value={send.from} />
      </ReviewRow>
      <ReviewRow label="Network">{network}</ReviewRow>
      <ReviewRow label="Network fee">Up to {feeText}</ReviewRow>
    </ReviewList>
  );
}
