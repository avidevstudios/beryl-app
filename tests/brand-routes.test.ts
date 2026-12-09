import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { routeDecision } from "@/lib/brand-routes";
import { activeNavKey, mainNav } from "@/components/nav/nav-config";
import { brandFrom } from "@/lib/brand";

// Phase S-1: one codebase, two apps. Each brand serves only its own routes.

const serve = { action: "serve" };
const other = { action: "other-app" };
const notFound = { action: "not-found" };

/** Every page route in app/, as a URL path ("[id]" segments become "x", route groups dropped). */
function pageRoutes(): { path: string; file: string }[] {
  const root = join(process.cwd(), "app");
  const out: { path: string; file: string }[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        if (name === "api") continue;
        walk(full);
      } else if (name === "page.tsx") {
        const segments = relative(root, dir)
          .split(sep)
          .filter((s) => s && !(s.startsWith("(") && s.endsWith(")")))
          .map((s) => (s.startsWith("[") ? "x" : s));
        out.push({ path: `/${segments.join("/")}`, file: relative(process.cwd(), full) });
      }
    }
  };
  walk(root);
  return out;
}

const MONEY_GROUPS = [`app${sep}(app)${sep}(beryva)`, `app${sep}(beryva-keys)`, `app${sep}(admin)`];
const SOCIAL_PREFIXES = ["/chat", "/groups", "/status", "/calls", "/channels", "/channel", "/u", "/search", "/join", "/onboarding", "/settings/privacy", "/settings/blocked"];

describe("brand switch", () => {
  it("only an exact 'bitkorra' picks BitKorra; anything else is Beryl", () => {
    expect(brandFrom("bitkorra")).toBe("bitkorra");
    expect(brandFrom(" BitKorra ")).toBe("bitkorra");
    expect(brandFrom(undefined)).toBe("beryl");
    expect(brandFrom("")).toBe("beryl");
    expect(brandFrom("beryva")).toBe("beryl");
  });
});

describe("BitKorra routes", () => {
  it("serves the landing page, sign-in, the money area, its settings, notifications and the admin console", () => {
    for (const path of [
      "/",
      "/login",
      "/wallet",
      "/wallet/swap",
      "/wallet/p2p/orders/abc",
      "/wallet/creator/act",
      "/wallet/keys/unlock",
      "/settings",
      "/settings/profile",
      "/settings/sign-in",
      "/settings/devices",
      "/settings/notifications",
      "/settings/appearance",
      "/notifications",
      "/admin",
      "/admin/users/abc",
    ]) {
      expect(routeDecision("bitkorra", path), path).toEqual(serve);
    }
  });

  it("serves no Beryl social page: each goes to Beryl instead", () => {
    for (const path of ["/chat", "/chat/abc", "/groups/abc/info", "/status", "/calls", "/channels", "/channels/c/abc", "/channel/ada", "/u/abc", "/u/abc/followers", "/search", "/join/token", "/onboarding", "/settings/privacy", "/settings/blocked"]) {
      expect(routeDecision("bitkorra", path), path).toEqual(other);
    }
  });

  it("answers no social API at all", () => {
    for (const path of [
      "/api/chats",
      "/api/messages/abc",
      "/api/groups",
      "/api/calls/abc/ice-servers",
      "/api/status/unseen",
      "/api/videos",
      "/api/communities/feed",
      "/api/community-posts/abc",
      "/api/channel",
      "/api/search/phone",
      "/api/songs/trending",
      "/api/invites/abc",
      "/api/inbox",
      "/api/users/abc",
      "/api/profile/phone/verify",
      "/api/settings/blocked",
    ]) {
      expect(routeDecision("bitkorra", path), path).toEqual(notFound);
    }
  });

  it("answers the money, admin, sign-in and account APIs", () => {
    for (const path of ["/api/beryva/sends", "/api/beryva/keys/status", "/api/admin/users", "/api/auth/otp/request", "/api/auth/wallet/verify", "/api/notifications/unread-count", "/api/settings/sign-in/wallets", "/api/settings/sessions", "/api/profile", "/api/profile/photo", "/api/uploads/sign", "/api/realtime/token", "/api/presence/heartbeat"]) {
      expect(routeDecision("bitkorra", path), path).toEqual(serve);
    }
  });

  it("every page found in app/ is either BitKorra's or sent to Beryl, and the social ones are never served", () => {
    const routes = pageRoutes();
    expect(routes.length).toBeGreaterThan(40);
    for (const { path, file } of routes) {
      const d = routeDecision("bitkorra", path);
      if (SOCIAL_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) expect(d, file).toEqual(other);
      if (MONEY_GROUPS.some((g) => file.startsWith(g))) expect(d, file).toEqual(serve);
    }
  });
});

describe("Beryl routes", () => {
  it("serves every social page and its own Wallet hand-off screen", () => {
    for (const path of ["/", "/login", "/chat/abc", "/status", "/calls", "/channels", "/u/abc", "/settings/privacy", "/onboarding", "/wallet"]) {
      expect(routeDecision("beryl", path), path).toEqual(serve);
    }
  });

  it("sends every other money page and the admin console to BitKorra, the key pages included", () => {
    const routes = pageRoutes();
    for (const { path, file } of routes) {
      if (path === "/wallet") continue;
      if (MONEY_GROUPS.some((g) => file.startsWith(g))) expect(routeDecision("beryl", path), file).toEqual(other);
    }
    expect(routeDecision("beryl", "/wallet/keys/unlock")).toEqual(other);
  });

  it("keeps only the read-only money APIs its chats and posts need", () => {
    expect(routeDecision("beryl", "/api/beryva/payments/0123456789abcdef01234567")).toEqual(serve);
    expect(routeDecision("beryl", "/api/beryva/creator/paid/0123456789abcdef01234567/media/0")).toEqual(serve);
    for (const path of ["/api/beryva/sends", "/api/beryva/sends/abc/submit", "/api/beryva/keys/status", "/api/beryva/keys/pin", "/api/beryva/creator/payments", "/api/beryva/naira/payouts", "/api/beryva/p2p/orders", "/api/admin/users", "/api/admin/switches"]) {
      expect(routeDecision("beryl", path), path).toEqual(notFound);
    }
  });
});

describe("shared by both", () => {
  it("static files, icons, health checks, the cron job and the error-tracking tunnel", () => {
    for (const brand of ["beryl", "bitkorra"] as const) {
      for (const path of ["/favicon.ico", "/robots.txt", "/sitemap.xml", "/manifest.webmanifest", "/brand/bitkorra/icon-512.png", "/noise.png", "/api/health", "/api/health/ready", "/api/cron/daily", "/monitoring"]) {
        expect(routeDecision(brand, path), `${brand} ${path}`).toEqual(serve);
      }
    }
  });
});

describe("navigation per brand", () => {
  // Phase UI: the owner's new order, with Channels renamed Explore (docs/design/new-ui/README.md).
  it("Beryl keeps its five areas in the owner's order", () => {
    expect(mainNav("beryl").map((i) => i.label)).toEqual(["Status", "Chats", "Explore", "Calls", "Wallet"]);
  });

  it("BitKorra shows only money areas, and every one of them is a page BitKorra serves", () => {
    const nav = mainNav("bitkorra");
    expect(nav.map((i) => i.label)).toEqual(["Wallet", "Swap", "P2P", "Names", "Activity"]);
    for (const item of nav) {
      expect(routeDecision("bitkorra", item.href)).toEqual(serve);
      expect(SOCIAL_PREFIXES.some((p) => item.href.startsWith(p))).toBe(false);
    }
  });

  it("the most specific item is the active one", () => {
    const nav = mainNav("bitkorra");
    expect(activeNavKey("/wallet", nav)).toBe("wallet");
    expect(activeNavKey("/wallet/send", nav)).toBe("wallet");
    expect(activeNavKey("/wallet/swap", nav)).toBe("swap");
    expect(activeNavKey("/wallet/p2p/orders/abc", nav)).toBe("p2p");
    expect(activeNavKey("/wallet/tx/abc", nav)).toBe("activity");
    expect(activeNavKey("/settings", nav)).toBeNull();
    expect(activeNavKey("/chat/abc", mainNav("beryl"))).toBe("chats");
  });
});

describe("Phase DEMO routes", () => {
  it("both apps answer Try the demo, the hand-off links and a demo account's arrival", () => {
    for (const brand of ["bitkorra", "beryl"] as const) {
      for (const path of ["/api/demo/start", "/api/demo/enter", "/api/demo/me", "/api/handoff"]) expect(routeDecision(brand, path), `${brand} ${path}`).toEqual(serve);
    }
  });

  it("the demo confirm page and its signing route live on BitKorra only", () => {
    expect(routeDecision("bitkorra", "/wallet/demo/confirm/0123456789abcdef01234567")).toEqual(serve);
    expect(routeDecision("bitkorra", "/api/beryva/demo/sends/0123456789abcdef01234567/confirm")).toEqual(serve);
    expect(routeDecision("beryl", "/wallet/demo/confirm/0123456789abcdef01234567")).toEqual(other);
    expect(routeDecision("beryl", "/api/beryva/demo/sends/0123456789abcdef01234567/confirm")).toEqual(notFound);
  });
});
