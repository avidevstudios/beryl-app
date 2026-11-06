import { APP_BRAND, bitkorraHref, viaHandoff, type AppBrand } from "@/lib/brand";

/**
 * Phase S-1: links from Beryl into BitKorra for the money steps that start
 * in Beryl (tips, unlocking and making paid posts, crypto in chats).
 * Kept browser-safe: no server imports.
 */

export type CreatorAction = "tip" | "unlock" | "paid";

const ACTIONS: CreatorAction[] = ["tip", "unlock", "paid"];
const TARGET_TYPES = ["channel_post", "community_post", "profile"] as const;
export type HandoffTargetType = (typeof TARGET_TYPES)[number];

/** BitKorra's page for a creator action, with an optional way back to the Beryl page it started on. */
export function creatorActionHref(action: CreatorAction, target: { type: string; id: string }, back: string | null, brand: AppBrand = APP_BRAND): string {
  const q = new URLSearchParams({ do: action, type: target.type, id: target.id });
  if (back) q.set("back", back);
  return bitkorraHref(`/wallet/creator/act?${q.toString()}`, brand);
}

/** Reads BitKorra's /wallet/creator/act query, or null when it doesn't make sense. */
export function parseCreatorAction(params: URLSearchParams): { action: CreatorAction; target: { type: HandoffTargetType; id: string } } | null {
  const action = params.get("do") as CreatorAction | null;
  const type = params.get("type") as HandoffTargetType | null;
  const id = params.get("id") ?? "";
  if (!action || !ACTIONS.includes(action) || !type || !TARGET_TYPES.includes(type) || !/^[0-9a-f]{24}$/i.test(id)) return null;
  // Unlocking and selling are for posts; a profile can only be tipped.
  if (action !== "tip" && type === "profile") return null;
  return { action, target: { type, id } };
}

/** Opens a BitKorra page in a new tab (crypto in a chat). Phase DEMO: through /api/handoff, so a demo account arrives signed in. */
export function openInBitKorra(path: string): void {
  window.open(APP_BRAND === "beryl" ? viaHandoff(path) : path, "_blank", "noopener,noreferrer");
}
