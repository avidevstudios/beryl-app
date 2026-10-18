import { CircleDashed, MessageCircle, Phone, SquarePlay, Wallet, type LucideIcon } from "lucide-react";

/**
 * Phase D-1: the app's destinations, in one place for the phone tab bar,
 * the tablet rail and the laptop sidebar (DESIGN_SPEC.md section 7).
 */

export type NavBadge = "status-unseen";

export interface MainNavItem {
  key: string;
  label: string;
  href: string;
  icon: LucideIcon;
  /** Paths (and their sub-pages) that count as this area. */
  match: string[];
  badge?: NavBadge;
}

/**
 * The main areas, in the owner's order (2026-10-15): Calls, Status, Channels,
 * Chats, Wallet. Chats is still where the app opens after sign-in. Groups are
 * a filter inside Chats.
 * The Chats tab has no unread total yet: counts are per row today and a total
 * needs a server endpoint (docs/DESIGN_BRIEF.md open question 8).
 */
export const MAIN_NAV: MainNavItem[] = [
  { key: "calls", label: "Calls", href: "/calls", icon: Phone, match: ["/calls"] },
  { key: "status", label: "Status", href: "/status", icon: CircleDashed, match: ["/status"], badge: "status-unseen" },
  { key: "channels", label: "Channels", href: "/channels", icon: SquarePlay, match: ["/channels", "/channel"] },
  { key: "chats", label: "Chats", href: "/chat", icon: MessageCircle, match: ["/chat", "/groups"] },
  // The money area (Beryva). "Wallet" in the navigation; Beryva stays the product name inside it.
  { key: "wallet", label: "Wallet", href: "/wallet", icon: Wallet, match: ["/wallet"] },
];

export function isActive(pathname: string, match: string[]): boolean {
  return match.some((m) => pathname === m || pathname.startsWith(`${m}/`));
}

/**
 * Screens that take the whole phone screen: no top bar and no tab bar, a back
 * arrow in their own header instead (DESIGN_SPEC.md section 7, "Phone").
 */
const FOCUSED_SCREENS: RegExp[] = [
  /^\/chat\/[^/]+/, // a chat, and /chat/new
  /^\/groups\/[^/]+/, // a group chat, group info, and /groups/new
  /^\/settings\/[^/]+/, // every settings sub-page
  /^\/channels\/c\/[^/]+\/(post|manage)/, // a community post, community moderator tools
  /^\/channels\/community\/new/, // creating a community
  /^\/channels\/song\/[^/]+/, // a song's page (Phase C-3)
  /^\/wallet\/send(\/|$)/, // sending and its review (Phase I-5, DESIGN_SPEC.md section 7)
];

export function isFocusedScreen(pathname: string): boolean {
  return FOCUSED_SCREENS.some((re) => re.test(pathname));
}

/**
 * Phase C-1: full-screen media (the Channels feed and shared post links).
 * The tab bar floats over the feed; there is no phone top bar and no bottom padding.
 */
export function isImmersiveScreen(pathname: string): boolean {
  // Phase C-2: the Community tab and community pages are ordinary pages.
  // Phase C-3: so is a song's page.
  if (pathname.startsWith("/channels/community") || pathname.startsWith("/channels/c/") || pathname.startsWith("/channels/song/")) return false;
  return pathname === "/channels" || pathname.startsWith("/channels/");
}
