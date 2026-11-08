import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";
import { isDemoVisitor } from "@/server/demo/realm";

/** Phase DEMO: naira isn't part of the demo, so a demo account on any naira page goes back to the wallet (the API refuses it too, server/demo/guard.ts). */
export default async function NairaLayout({ children }: { children: ReactNode }) {
  const userId = await getCurrentUserId();
  if (userId && (await isDemoVisitor(userId))) redirect("/wallet");
  return children;
}
