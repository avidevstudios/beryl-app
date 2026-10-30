import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";
import { KeyPageFrame } from "@/components/beryva/keys/key-page-frame";
import { UnlockScreen } from "@/components/beryva/keys/unlock-screen";

export const metadata: Metadata = { title: "Unlock BitKorra" };

/** Phase I-4: the Beryva lock screen. `next` is where to go after unlocking (Wallet pages only). */
export default async function UnlockPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) redirect("/login");
  const { next } = await searchParams;
  // Phase I-5: a Wallet page, with an optional simple query (the send screen's ?asset=…&chat=…).
  const safeNext =
    typeof next === "string" && /^\/wallet(\/[A-Za-z0-9/_-]*)?(\?[A-Za-z0-9=&_-]{0,200})?$/.test(next) && !next.startsWith("/wallet/keys") ? next : "/wallet";
  return (
    <KeyPageFrame title="Unlock BitKorra">
      <UnlockScreen userId={userId} next={safeNext} />
    </KeyPageFrame>
  );
}
