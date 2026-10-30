import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

/**
 * Phase W-2: what goes on chain about a post or a profile is a 32-byte
 * hash of Beryl's own id, never the content, a name or anything personal.
 *
 * - A tip's `reference`: which post or profile it was for.
 * - A paid post's `post_id` (Solana) or `postId` (Sepolia).
 *
 * The prefix keeps the two kinds and the post types apart, so a hash of
 * one can never be read as another.
 */
export type TipTargetType = "channel_post" | "community_post" | "profile";
export type PaidPostType = "channel_post" | "community_post";

const enc = new TextEncoder();

export function tipReference(type: TipTargetType, id: string): Uint8Array {
  return sha256(enc.encode(`beryl:tip:${type}:${id}`));
}

export function paidPostId(type: PaidPostType, id: string): Uint8Array {
  return sha256(enc.encode(`beryl:paid:${type}:${id}`));
}

export const hex32 = (b: Uint8Array): `0x${string}` => `0x${bytesToHex(b)}`;
