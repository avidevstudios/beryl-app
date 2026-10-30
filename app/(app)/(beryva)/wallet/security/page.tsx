import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { SecurityScreen } from "@/components/beryva/security-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";
import { getCurrentUserId } from "@/server/lib/session";

export const metadata: Metadata = { title: "BitKorra security" };
export const dynamic = "force-dynamic";

/** Phase I-4: Beryva security (recovery phrase, PIN, passkeys, devices, start over). */
export default async function SecurityPage() {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  const userId = await getCurrentUserId();
  if (!userId) redirect("/login");
  return <SecurityScreen userId={userId} />;
}
