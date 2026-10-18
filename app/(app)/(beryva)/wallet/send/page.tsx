import type { Metadata } from "next";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { SendScreen } from "@/components/beryva/send/send-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";
import { walletAsset } from "@/lib/beryva/networks";

export const metadata: Metadata = { title: "Send" };
export const dynamic = "force-dynamic";

const ID = /^[0-9a-f]{24}$/i;

/** Phase I-5: send ETH, USDC, SOL or BTC (test networks). `chat` / `group` start it from a conversation. */
export default async function SendPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  const q = await searchParams;
  const asset = walletAsset(String(q.asset ?? "").toUpperCase())?.key ?? null;
  const id = (v: string | undefined) => (v && ID.test(v) ? v : null);
  return (
    <SendScreen
      asset={asset}
      chatId={id(q.chat)}
      groupId={id(q.chat) ? null : id(q.group)}
      toUserId={id(q.to)}
      fromWalletId={id(q.from)}
      walletConnectProjectId={process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim() || null}
    />
  );
}
