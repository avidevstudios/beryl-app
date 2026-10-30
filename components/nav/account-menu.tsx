"use client";

import { ChevronsUpDown, LogOut, Monitor, Moon, Settings, Sun, UserRound } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Menu, type MenuEntry } from "@/components/ui/menu";
import { useTheme } from "@/components/theme-provider";
import { useCurrentUser } from "@/hooks/use-current-user";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { APP_BRAND } from "@/lib/brand";

async function logOut() {
  await api.post("/api/auth/logout");
  // A full page load, not clear() + push(): clearing the cache made the still-mounted nav, bell,
  // heartbeat and call manager refetch signed-in endpoints as a signed-out user. A new document
  // also drops the client router cache, so Back asks the server again (which redirects to /login).
  window.location.replace("/login");
}

/**
 * Phase D-1: the avatar menu: Your profile, Settings, Theme, Log out
 * (DESIGN_SPEC.md section 7). A bottom sheet on phones, a menu beside the
 * navigation from 640 px. Replaces the old loose theme toggle and log-out icons.
 */
export function AccountMenu({ variant }: { variant: "icon" | "rail" | "row" }) {
  const { data } = useCurrentUser();
  const { theme, setTheme } = useTheme();
  const user = data?.user;
  const name = user?.name ?? "Your account";

  const entries: MenuEntry[] = [
    // Phase S-1: BitKorra has no public profiles; "Your profile" is the profile settings there.
    ...(user ? [{ label: "Your profile", href: APP_BRAND === "bitkorra" ? "/settings/profile" : `/u/${user.userId}`, icon: <UserRound className="h-5 w-5" aria-hidden="true" /> }] : []),
    { label: "Settings", href: "/settings", icon: <Settings className="h-5 w-5" aria-hidden="true" /> },
    { type: "separator" },
    { type: "label", label: "Theme" },
    { type: "radio", label: "System", checked: theme === "system", onSelect: () => setTheme("system"), icon: <Monitor className="h-5 w-5" aria-hidden="true" /> },
    { type: "radio", label: "Light", checked: theme === "light", onSelect: () => setTheme("light"), icon: <Sun className="h-5 w-5" aria-hidden="true" /> },
    { type: "radio", label: "Dark", checked: theme === "dark", onSelect: () => setTheme("dark"), icon: <Moon className="h-5 w-5" aria-hidden="true" /> },
    { type: "separator" },
    { label: "Log out", onSelect: () => void logOut(), icon: <LogOut className="h-5 w-5" aria-hidden="true" /> },
  ];

  return (
    <Menu
      label="Your account"
      entries={entries}
      sheetOnMobile
      side={variant === "icon" ? "bottom" : variant === "rail" ? "right" : "top"}
      align={variant === "row" ? "start" : "end"}
      className={cn(variant === "row" && "w-full")}
      trigger={(props) => (
        <button
          {...props}
          type="button"
          aria-label={variant === "row" ? undefined : "Your account"}
          className={cn(
            "flex items-center rounded-full transition-colors duration-fast",
            variant === "icon" && "h-11 w-11 justify-center hover:bg-surface-raised",
            variant === "rail" && "h-11 w-11 justify-center hover:bg-surface",
            variant === "row" && "h-tap w-full gap-3 rounded px-2 text-left text-sm font-medium text-text hover:bg-surface"
          )}
        >
          <Avatar src={user?.avatarUrl} name={name} size={variant === "row" ? "sm" : "md"} />
          {variant === "row" && (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{user?.name ?? "Your account"}</span>
                <span className="block text-xs font-normal text-text-muted">Your account</span>
              </span>
              <ChevronsUpDown className="h-4 w-4 text-text-muted" aria-hidden="true" />
            </>
          )}
        </button>
      )}
    />
  );
}
