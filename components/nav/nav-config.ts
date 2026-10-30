import { ArrowLeftRight, AtSign, CircleDashed, History, MessageCircle, Phone, SquarePlay, Store, Wallet, type LucideIcon } from "lucide-react";
import { APP_BRAND, type AppBrand } from "@/lib/brand";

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
const BERYL_NAV: MainNavItem[] = [
  { key: "calls", label: "Calls", href: "/calls", icon: Phone, match: ["/calls"] },
  { key: "status", label: "Status", href: "/status", icon: CircleDashed, match: ["/status"], badge: "status-unseen" },
  { key: "channels", label: "Channels", href: "/channels", icon: SquarePlay, match: ["/channels", "/channel"] },
  { key: "chats", label: "Chats", href: "/chat", icon: MessageCircle, match: ["/chat", "/groups"] },
  // Phase S-1: the money area lives on BitKorra; Beryl's Wallet tab is the "Powered by BitKorra" screen.
  { key: "wallet", label: "Wallet", href: "/wallet", icon: Wallet, match: ["/wallet"] },
];

/**
 * Phase S-1: BitKorra's areas. Wallet covers the home, assets, send,
 * receive, naira, creator and security pages; the others are the money
 * features people use most. Settings and notifications are in the top bar.
 */
const BITKORRA_NAV: MainNavItem[] = [
  { key: "wallet", label: "Wallet", href: "/wallet", icon: Wallet, match: ["/wallet"] },
  { key: "swap", label: "Swap", href: "/wallet/swap", icon: ArrowLeftRight, match: ["/wallet/swap"] },
  { key: "p2p", label: "P2P", href: "/wallet/p2p", icon: Store, match: ["/wallet/p2p"] },
  { key: "names", label: "Names", href: "/wallet/names", icon: AtSign, match: ["/wallet/names"] },
  { key: "activity", label: "Activity", href: "/wallet/history", icon: History, match: ["/wallet/history", "/wallet/tx"] },
];

export function mainNav(brand: AppBrand = APP_BRAND): MainNavItem[] {
  return brand === "bitkorra" ? BITKORRA_NAV : BERYL_NAV;
}

export const MAIN_NAV: MainNavItem[] = mainNav();

/** The key of the one active item: the longest match wins, so /wallet/swap is Swap, not Wallet. */
export function activeNavKey(pathname: string, items: MainNavItem[] = MAIN_NAV): string | null {
  let best: { key: string; length: number } | null = null;
  for (const item of items) {
    for (const m of item.match) {
      if ((pathname === m || pathname.startsWith(`${m}/`)) && (!best || m.length > best.length)) best = { key: item.key, length: m.length };
    }
  }
  return best?.key ?? null;
}

/** Search finds people and posts: a Beryl feature. */
export const SHOW_SEARCH = APP_BRAND === "beryl";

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
