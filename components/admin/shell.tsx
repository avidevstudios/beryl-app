"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, CheckCheck, FileWarning, Gauge, History, LogOut, Music, Power, Scale, Users, Wallet, AtSign, HandCoins } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SkeletonList } from "@/components/ui/skeleton";
import { AdminDoor, type DoorState } from "@/components/admin/door";
import { adminApi, errorText, lastAdminRequestAt, STEP_UP_EVENT } from "@/lib/admin/api";
import { useAdminMe } from "@/hooks/admin/use-admin";
import { can, ADMIN_IDLE_MINUTES, ROLE_LABELS, type AdminPermission } from "@/lib/admin/config";
import { cn } from "@/lib/utils";

/**
 * Phase A-1: the console's frame. Its own route group and layout, outside
 * Beryl's app shell (no realtime, no calls, no Beryl navigation), so it
 * can move to its own subdomain. Shows the door until a step-up is live,
 * then the console with only the sections this role can use.
 */
const NAV: { href: string; label: string; icon: typeof Gauge; permission: AdminPermission }[] = [
  { href: "/admin", label: "Dashboard", icon: Gauge, permission: "dashboard.view" },
  { href: "/admin/approvals", label: "Approvals", icon: CheckCheck, permission: "dashboard.view" },
  { href: "/admin/users", label: "People", icon: Users, permission: "users.view" },
  { href: "/admin/kyc", label: "KYC review", icon: BadgeCheck, permission: "kyc.review" },
  { href: "/admin/moderation", label: "Moderation", icon: FileWarning, permission: "moderation.act" },
  { href: "/admin/money", label: "Money", icon: Wallet, permission: "money.view" },
  { href: "/admin/disputes", label: "Disputes", icon: Scale, permission: "disputes.view" },
  { href: "/admin/switches", label: "Kill switches", icon: Power, permission: "switches.pause" },
  { href: "/admin/songs", label: "Songs", icon: Music, permission: "songs.manage" },
  { href: "/admin/names", label: "Names", icon: AtSign, permission: "users.view" },
  { href: "/admin/creator", label: "Tips and paid posts", icon: HandCoins, permission: "money.view" },
  { href: "/admin/audit", label: "Audit log", icon: History, permission: "audit.view" },
];

export function AdminShell({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const door = useQuery({
    queryKey: ["admin-door"],
    queryFn: () => adminApi.get<{ door: DoorState; steppedUp: boolean }>("/api/admin/door"),
    retry: false,
    refetchOnWindowFocus: true,
  });

  // A 401 from any console request: the admin session ended. Back to the door.
  useEffect(() => {
    const onEnded = () => void qc.invalidateQueries({ queryKey: ["admin-door"] });
    window.addEventListener(STEP_UP_EVENT, onEnded);
    return () => window.removeEventListener(STEP_UP_EVENT, onEnded);
  }, [qc]);

  if (door.isLoading) return <SkeletonList rows={3} label="Opening the console" />;
  if (door.error || !door.data) {
    return (
      <main className="mx-auto max-w-[480px] px-gutter py-16">
        <p role="alert" className="text-sm text-danger">
          {errorText(door.error, "Couldn't open the console. Reload the page.")}
        </p>
      </main>
    );
  }
  if (!door.data.steppedUp) {
    return (
      <AdminDoor
        door={door.data.door}
        onIn={() => {
          qc.removeQueries({ queryKey: ["admin"] });
          void qc.invalidateQueries({ queryKey: ["admin-door"] });
        }}
      />
    );
  }
  return <Console onLeft={() => void qc.invalidateQueries({ queryKey: ["admin-door"] })}>{children}</Console>;
}

function Console({ children, onLeft }: { children: ReactNode; onLeft: () => void }) {
  const me = useAdminMe();
  const pathname = usePathname();
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  const [idleLeft, setIdleLeft] = useState(ADMIN_IDLE_MINUTES * 60);

  // The server ends the session after 15 idle minutes; this shows the time left and returns to the door when it runs out.
  useEffect(() => {
    const t = setInterval(() => {
      const left = Math.max(0, Math.round((lastAdminRequestAt() + ADMIN_IDLE_MINUTES * 60_000 - Date.now()) / 1000));
      setIdleLeft(left);
      if (left === 0) window.dispatchEvent(new Event(STEP_UP_EVENT));
    }, 15_000);
    return () => clearInterval(t);
  }, []);

  const leave = async () => {
    setLeaving(true);
    try {
      await adminApi.delete("/api/admin/session");
    } finally {
      setLeaving(false);
      onLeft();
      router.push("/admin");
    }
  };

  const role = me.data?.role;
  const items = NAV.filter((n) => can(role, n.permission));
  const active = (href: string) => (href === "/admin" ? pathname === "/admin" : pathname === href || pathname.startsWith(`${href}/`));

  return (
    <div className="min-h-screen bg-bg lg:grid lg:grid-cols-[240px_1fr]">
      <aside className="border-b-hairline border-border bg-bg lg:sticky lg:top-0 lg:h-screen lg:border-b-0 lg:border-r-hairline">
        <div className="flex items-center justify-between gap-2 px-gutter py-4">
          <Link href="/admin" className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded bg-accent font-display text-base font-medium text-on-accent" aria-hidden="true">
              B
            </span>
            <span className="font-display text-base font-medium text-text">Admin</span>
          </Link>
          {role && <span className="text-xs text-text-muted">{ROLE_LABELS[role]}</span>}
        </div>
        <nav aria-label="Console" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:overflow-visible">
          {items.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              aria-current={active(n.href) ? "page" : undefined}
              className={cn(
                "flex h-11 shrink-0 items-center gap-3 rounded px-3 text-sm",
                active(n.href) ? "bg-surface font-medium text-accent-text" : "text-text hover:bg-surface"
              )}
            >
              <n.icon className="h-5 w-5" aria-hidden="true" />
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="hidden flex-col gap-2 border-t-hairline border-border px-gutter py-4 lg:flex">
          <p className="text-xs text-text-muted">Locks after {Math.ceil(idleLeft / 60)} min without activity.</p>
          <Button size="sm" variant="secondary" onClick={() => void leave()} loading={leaving} loadingText="Leaving…">
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Leave console
          </Button>
          <Link href="/wallet" className="text-xs text-text-muted hover:underline">
            Back to BitKorra
          </Link>
        </div>
      </aside>
      <main className="flex min-w-0 flex-col gap-6 px-gutter py-6 lg:px-8">
        <div className="flex items-center justify-between gap-2 lg:hidden">
          <p className="text-xs text-text-muted">Locks after {Math.ceil(idleLeft / 60)} min idle.</p>
          <Button size="sm" variant="secondary" onClick={() => void leave()} loading={leaving} loadingText="Leaving…">
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Leave
          </Button>
        </div>
        <div className="w-full max-w-[1200px]">{children}</div>
      </main>
    </div>
  );
}
