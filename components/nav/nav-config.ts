import { ArrowLeftRight, AtSign, CircleDashed, Clock, MessageCircle, Phone, SquarePlay, Users, Wallet, type LucideIcon } from "lucide-react";
import { APP_BRAND, type AppBrand } from "@/lib/brand";

/**
 * The app's destinations, in one place for the phone tab bar (under 1024 px)
 * and the laptop side menu (1024 px and up).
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
 * Phase UI: Beryl's tabs in the new order (docs/design/new-ui/README.md):
 * Status, Chats, Explore, Calls, Wallet. Explore is the renamed Channels; its
 * routes stay /channels. Chats is still where the app opens after sign-in,
 * and groups are a filter inside Chats.
 */
const BERYL_NAV: MainNavItem[] = [
  { key: "status", label: "Status", href: "/status", icon: CircleDashed, match: ["/status"], badge: "status-unseen" },
  { key: "chats", label: "Chats", href: "/chat", icon: MessageCircle, match: ["/chat", "/groups"] },
  { key: "channels", label: "Explore", href: "/channels", icon: SquarePlay, match: ["/channels", "/channel"] },
  { key: "calls", label: "Calls", href: "/calls", icon: Phone, match: ["/calls"] },
  // Phase S-1: the money area lives on BitKorra; Beryl's Wallet tab is the "Powered by BitKorra" screen.
  { key: "wallet", label: "Wallet", href: "/wallet", icon: Wallet, match: ["/wallet"] },
];

/**
 * BitKorra's tabs: Wallet, Swap, P2P, Names, Activity. Wallet covers the home,
 * coins, send, receive, naira, creator and security pages. Settings and
 * notifications open from the wallet home's top bar.
 */
const BITKORRA_NAV: MainNavItem[] = [
  { key: "wallet", label: "Wallet", href: "/wallet", icon: Wallet, match: ["/wallet"] },
  { key: "swap", label: "Swap", href: "/wallet/swap", icon: ArrowLeftRight, match: ["/wallet/swap"] },
  { key: "p2p", label: "P2P", href: "/wallet/p2p", icon: Users, match: ["/wallet/p2p"] },
  { key: "names", label: "Names", href: "/wallet/names", icon: AtSign, match: ["/wallet/names"] },
  { key: "activity", label: "Activity", href: "/wallet/history", icon: Clock, match: ["/wallet/history", "/wallet/tx"] },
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
 * Screens that take the whole phone screen: no tab bar, a back button in their
 * own header instead (a chat, settings sub-pages, sending).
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
 * Phase C-1: full-screen media (the Explore feed and shared post links).
 * The tab bar floats over the feed, with no bottom padding.
 */
export function isImmersiveScreen(pathname: string): boolean {
  // Phase C-2: the Community tab and community pages are ordinary pages.
  // Phase C-3: so is a song's page.
  if (pathname.startsWith("/channels/community") || pathname.startsWith("/channels/c/") || pathname.startsWith("/channels/song/")) return false;
  return pathname === "/channels" || pathname.startsWith("/channels/");
}
