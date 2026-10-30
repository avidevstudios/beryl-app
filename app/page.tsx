import { redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";
import { APP_BRAND, BRAND } from "@/lib/brand";
import { BitKorraLanding } from "@/components/landing/bitkorra-landing";
import { CONTRACTS_REPO_URL } from "@/lib/bitkorra-onchain";

export default async function RootPage() {
  const userId = await getCurrentUserId();
  if (userId) redirect(BRAND.homePath);
  // Phase S-1: BitKorra has a public landing page; Beryl goes straight to sign-in.
  if (APP_BRAND === "bitkorra") return <BitKorraLanding contractsRepoUrl={contractsRepoUrl()} />;
  redirect("/login");
}

/** The public contracts repo; NEXT_PUBLIC_CONTRACTS_REPO_URL only overrides it (for example after a rename). */
function contractsRepoUrl(): string {
  const v = process.env.NEXT_PUBLIC_CONTRACTS_REPO_URL?.trim();
  return v && v.startsWith("https://") ? v : CONTRACTS_REPO_URL;
}
