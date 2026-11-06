// Phase 11 — client-side notification helpers: wording, relative time, and
// browser (desktop) notification rules. Pure / browser-guarded so they're
// easy to test.

import { isMediaKind, MEDIA_KIND_LABELS } from "@/lib/media-config";
import { BRAND } from "@/lib/brand";
import type { AppNotification, InboxItem } from "@/types/api";
import { securityEventText } from "@/lib/beryva/security-events";
import { noticeText } from "@/lib/notices";

/** "Ann" + "started following you" — the actor name is rendered bold. */
export function describeNotification(n: AppNotification): { actorName: string; action: string } {
  const actorName = n.actor?.name ?? "Someone";
  const groupName = n.group?.name ?? "a group";
  switch (n.type) {
    case "follow":
      return { actorName, action: "started following you" };
    case "friendship":
      return { actorName, action: "followed you back. You're now friends" };
    case "group_added":
      return { actorName, action: `added you to ${groupName}` };
    case "group_admin":
      return { actorName, action: `made you an admin of ${groupName}` };
    case "group_join_request":
      return { actorName, action: `requested to join ${groupName}` };
    case "group_join_approved":
      return { actorName, action: `approved your request to join ${groupName}` };
    case "missed_call":
      return { actorName, action: `called you (missed ${n.callType === "video" ? "video" : "voice"} call)` };
    case "video_like":
      return { actorName, action: "liked your video" };
    case "video_comment":
      return { actorName, action: "commented on your video" };
    case "missed_group_call":
      return { actorName, action: `started a ${n.callType === "video" ? "video" : "voice"} call in ${groupName} (missed)` };
    case "community_reply":
      return { actorName, action: `replied to your post in ${n.community?.name ?? "a community"}` };
    case "community_like":
      return { actorName, action: `liked your post in ${n.community?.name ?? "a community"}` };
    case "community_repost":
      return { actorName, action: `reposted your post in ${n.community?.name ?? "a community"}` };
    case "community_mention":
      return { actorName, action: `mentioned you in ${n.community?.name ?? "a community"}` };
    case "community_join_request":
      return { actorName, action: `asked to join ${n.community?.name ?? "your community"}` };
    case "community_join_approved":
      return { actorName, action: `approved your request to join ${n.community?.name ?? "a community"}` };
    case "community_report":
      return { actorName: "A post", action: `in ${n.community?.name ?? "your community"} was reported. Review it` };
    // Phase I-3: security alerts. "Security" stands in for a person's name.
    case "beryva_wallet_linked":
      return {
        actorName: "Security",
        action: `A wallet${n.detail ? ` (${n.detail})` : ""} was linked to your account. If this wasn't you, unlink it in Wallet and log out your other devices.`,
      };
    // Phase I-4: in-app wallet security events (the event is in `detail`).
    case "beryva_security":
      return { actorName: "Security", action: securityEventText(n.detail) };
    // Phase A-1: notices from Beryl about your account.
    case "beryl_notice":
      return { actorName: BRAND.name, action: noticeText(n.detail) };
    case "beryva_wallet_unlinked":
      return {
        actorName: "Security",
        action: `A wallet${n.detail ? ` (${n.detail})` : ""} was unlinked from your account. If this wasn't you, log out your other devices in Settings.`,
      };
    // Phase I-5: Beryva payments. `detail` is "event|amount|symbol"; the actor is the sender of crypto you received.
    case "beryva_payment": {
      const [event, amount = "", symbol = "", amountOut = "", symbolOut = ""] = (n.detail ?? "").split("|");
      const what = `${amount} ${symbol}`.trim() || "crypto";
      // Phase I-8: P2P orders. `detail` is "event|ref|amount".
      if (event?.startsWith("p2p_")) {
        const ref = amount;
        const what = symbol ? ` (${symbol})` : "";
        const P2P: Record<string, string> = {
          p2p_order_opened: `opened P2P order ${ref}${what} with you.`,
          p2p_escrow_funded: `locked the crypto for order ${ref} in escrow. You can pay now.`,
          p2p_marked_paid: `says they paid for order ${ref}. Check your account before you release.`,
          p2p_released: `released the crypto for order ${ref}. It's in your wallet.`,
          p2p_refunded: `took back the crypto for order ${ref} after the payment window ended.`,
          p2p_cancelled: `cancelled order ${ref}.`,
          p2p_expired: `didn't lock the crypto in time, so order ${ref} expired.`,
          p2p_dispute_opened: `opened a dispute on order ${ref}. BitKorra will review it.`,
          p2p_resolved_buyer: `BitKorra resolved the dispute on order ${ref} for the buyer.`,
          p2p_resolved_seller: `BitKorra resolved the dispute on order ${ref} for the seller.`,
          p2p_message: `sent a message on order ${ref}.`,
        };
        const text = P2P[event] ?? `updated order ${ref}.`;
        return event.startsWith("p2p_resolved") ? { actorName: "BitKorra", action: text.replace(/^BitKorra /, "") } : { actorName, action: text };
      }
      // Phase W-2: tips and paid posts. `detail` is "event|amount|coin".
      if (event === "tip_received") return { actorName, action: `tipped you ${what}. It's in your wallet.` };
      if (event === "sale_received") return { actorName, action: `bought your paid post for ${what}. It's in your wallet.` };
      if (event === "tip_sent") return { actorName: "BitKorra", action: `Your tip of ${what} went through.` };
      if (event === "purchase_done") return { actorName: "BitKorra", action: `You unlocked a paid post for ${what}.` };
      // Phase I-6: Beryva Swap.
      if (event === "swap_sent") return { actorName: "BitKorra", action: `Your swap of ${what} for about ${amountOut} ${symbolOut} is on its way.` };
      if (event === "swap_confirmed") return { actorName: "BitKorra", action: `Your swap is confirmed: ${what} for ${amountOut} ${symbolOut}.` };
      if (event === "swap_failed") return { actorName: "BitKorra", action: `Your swap of ${what} didn't go through. Open it to see why.` };
      // Phase I-7: naira. `detail` is "event|₦amount|extra".
      if (event?.startsWith("naira_")) {
        const naira = amount;
        if (event === "naira_deposit") return { actorName: "BitKorra", action: `${naira} arrived in your naira account.` };
        if (event === "naira_received_from") return { actorName, action: `sent you ${naira}. It's in your naira balance.` };
        if (event === "naira_sent") return { actorName: "BitKorra", action: `You sent ${naira}${symbol ? ` to ${symbol}` : ""}.` };
        if (event === "naira_payout_done") return { actorName: "BitKorra", action: `Your bank transfer of ${naira} went through.` };
        if (event === "naira_payout_failed") return { actorName: "BitKorra", action: `Your bank transfer of ${naira} didn't go through. The money is back in your naira balance.` };
        if (event === "naira_buy_done") return { actorName: "BitKorra", action: `You bought ${symbol} for ${naira}. It's in your BitKorra wallet.` };
        if (event === "naira_buy_failed") return { actorName: "BitKorra", action: `Your buy for ${naira} didn't go through. The naira is back in your balance.` };
        if (event === "naira_sell_done") return { actorName: "BitKorra", action: `You sold ${symbol}. ${naira} is in your naira balance.` };
        return { actorName: "BitKorra", action: `Your sale of ${symbol || "crypto"} didn't go through. Open it to see why.` };
      }
      if (event === "received_from") return { actorName, action: `sent you ${what}. It's in your BitKorra wallet.` };
      if (event === "received") return { actorName: "BitKorra", action: `You received ${what} in your BitKorra wallet.` };
      if (event === "sent") return { actorName: "BitKorra", action: `You sent ${what}. It's on its way.` };
      if (event === "confirmed") return { actorName: "BitKorra", action: `Your send of ${what} is confirmed.` };
      return { actorName: "BitKorra", action: `Your send of ${what} didn't go through. Open it to see why.` };
    }
    case "message_reaction":
      return {
        actorName,
        action: [`reacted${n.emoji ? ` ${n.emoji}` : ""} to your message`, n.group ? `in ${n.group.name}` : null]
          .filter(Boolean)
          .join(" "),
      };
  }
}

export function formatRelativeTime(iso: string, now: number = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** The list row's preview line (the same wording as the old chat/group list items, plus deleted). */
export function inboxPreview(item: Pick<InboxItem, "kind" | "lastMessage">): string {
  const m = item.lastMessage;
  if (!m) return "No messages yet";
  if (m.isDeleted) return m.isMine ? "🚫 You deleted this message" : "🚫 This message was deleted";
  const prefix = m.isMine ? "You: " : "";
  const fallback = isMediaKind(m.type) ? MEDIA_KIND_LABELS[m.type] : "[Message]";
  return `${prefix}${m.text ?? fallback}`;
}

// ---------------------------------------------------------------------------
// Browser notifications
// ---------------------------------------------------------------------------

const PREF_KEY = "beryl:desktop-notifications";
const PROMPT_DISMISSED_KEY = "beryl:desktop-notifications-prompt-dismissed";

export type DesktopPermission = "granted" | "denied" | "default" | "unsupported";

export function desktopPermission(): DesktopPermission {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return window.Notification.permission;
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode / blocked storage: the preference just won't persist.
  }
}

/** The user's opt-in (per browser). Off unless they turned it on. */
export function desktopNotificationsEnabled(): boolean {
  return typeof window !== "undefined" && readStorage(PREF_KEY) === "on";
}

export function setDesktopNotificationsEnabled(enabled: boolean): void {
  writeStorage(PREF_KEY, enabled ? "on" : "off");
}

export function desktopPromptDismissed(): boolean {
  return typeof window !== "undefined" && readStorage(PROMPT_DISMISSED_KEY) === "1";
}

export function dismissDesktopPrompt(): void {
  writeStorage(PROMPT_DISMISSED_KEY, "1");
}

/**
 * Asks for permission — only ever call this from a click (a settings
 * toggle or the one-time prompt), never on page load. Turns the
 * preference on when granted.
 */
export async function enableDesktopNotifications(): Promise<DesktopPermission> {
  if (desktopPermission() === "unsupported") return "unsupported";
  const result = await window.Notification.requestPermission();
  setDesktopNotificationsEnabled(result === "granted");
  return result;
}

export interface DesktopNotificationContext {
  tabHidden: boolean;
  enabled: boolean;
  permission: DesktopPermission;
  /** The conversation is muted by this user. */
  muted: boolean;
  /** The user caused it themselves (e.g. their own message from another tab). */
  isOwn: boolean;
}

/** Only when the tab is hidden, the user opted in and granted permission, and it isn't muted or their own. */
export function shouldShowDesktopNotification(ctx: DesktopNotificationContext): boolean {
  return ctx.tabHidden && ctx.enabled && ctx.permission === "granted" && !ctx.muted && !ctx.isOwn;
}

/** Shows one; clicking it focuses this tab and navigates to `href`. `tag` collapses repeats (e.g. per chat). */
export function showDesktopNotification(
  options: { title: string; body: string; tag: string; href: string | null; icon?: string | null },
  navigate: (href: string) => void
): void {
  if (desktopPermission() !== "granted") return;
  try {
    const n = new window.Notification(options.title, {
      body: options.body,
      tag: options.tag,
      ...(options.icon ? { icon: options.icon } : {}),
    });
    n.onclick = () => {
      window.focus();
      if (options.href) navigate(options.href);
      n.close();
    };
  } catch {
    // Some browsers (e.g. Android Chrome) only allow notifications from a service worker — deferred to Phase 16.
  }
}
