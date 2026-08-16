import { redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";

export default async function RootPage() {
  const userId = await getCurrentUserId();
  redirect(userId ? "/chat" : "/login");
}
