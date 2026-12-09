import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * Phase C-2: Following | Explore | Community at the top of the Community
 * screens, as links (Following and Explore live in the full-screen feed).
 */
export function ChannelsSectionTabs({ className }: { className?: string }) {
  const tabs = [
    // Phase UI: the Community and Explore designs' order.
    { href: "/channels/community", label: "Community", current: true },
    { href: "/channels", label: "Explore", current: false },
    { href: "/channels?tab=following", label: "Following", current: false },
  ];
  return (
    <nav
      aria-label="Channels"
      className={cn(
        "flex justify-center gap-[22px]",
        className,
      )}
    >
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.current ? "page" : undefined}
          className={cn(
            "flex h-tap items-center border-b-2 px-1 text-[15px] font-semibold transition-colors duration-fast",
            t.current
              ? "border-accent text-text"
              : "border-transparent text-text-muted hover:text-text",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
