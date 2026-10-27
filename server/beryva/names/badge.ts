import type { Types } from "mongoose";
import { isBeryvaEnabled } from "@/server/beryva/config";
import { verifiedNameOf } from "@/server/beryva/names/names.service";
import { fullName } from "@/lib/beryva/names/rules";

/** A profile never waits longer than this for Solana devnet: past it, no badge this time (the cache fills in the background). */
export const BADGE_WAIT_MS = 1_500;

/**
 * Phase W-1: the name.beryl a profile shows as verified, or null. Checked
 * on the server (names.service.ts verifiedNameOf: their primary name,
 * owned on chain by one of their own Solana wallets) and cached a minute.
 */
export async function profileVerifiedName(userId: string | Types.ObjectId): Promise<string | null> {
  if (!isBeryvaEnabled()) return null;
  const lookup = verifiedNameOf(userId).catch(() => null);
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), BADGE_WAIT_MS));
  const found = await Promise.race([lookup, timeout]);
  return found ? fullName(found.name) : null;
}
