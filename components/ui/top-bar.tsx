import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { cn } from "@/lib/utils";

/** The 44 px round card button that goes back (every sub-page in docs/design/new-ui). */
export const backButtonClass =
  "flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line/[0.14] bg-surface text-light transition-colors duration-fast hover:bg-surface-raised hover:text-text";

export function BackButton({ href, onClick, label = "Back", className }: { href?: string; onClick?: () => void; label?: string; className?: string }) {
  const icon = <ChevronLeft className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />;
  if (href) {
    return (
      <Link href={href} aria-label={label} className={cn(backButtonClass, className)}>
        {icon}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} aria-label={label} className={cn(backButtonClass, className)}>
      {icon}
    </button>
  );
}

interface TopBarProps {
  title: ReactNode;
  /** Sub-pages: a back button to this path (or `onBack`). Main pages leave both out. */
  backHref?: string;
  onBack?: () => void;
  backLabel?: string;
  /** Before the title on main pages, e.g. the avatar that opens your profile. */
  leading?: ReactNode;
  /** Right side: icon buttons or a text action. */
  actions?: ReactNode;
  /** "main": 24 px / 800 page title. "sub": 20 px / 700 title after a back button. */
  size?: "main" | "sub";
  /** A line under the title (muted, 13 px). */
  description?: ReactNode;
  className?: string;
  titleId?: string;
}

/**
 * Phase UI: the top of a page (docs/design/new-ui): a back button and a 20 px
 * title on sub-pages, a 24 px / 800 title on main pages, actions on the right.
 */
export function TopBar({ title, backHref, onBack, backLabel, leading, actions, size, description, className, titleId }: TopBarProps) {
  const hasBack = Boolean(backHref || onBack);
  const variant = size ?? (hasBack ? "sub" : "main");
  return (
    <div className={cn("flex flex-col", className)}>
      <div className="flex min-h-11 items-center gap-3">
        {hasBack && <BackButton href={backHref} onClick={onBack} label={backLabel} />}
        {leading}
        <h1 id={titleId} className={cn("min-w-0 flex-1 truncate text-text", variant === "main" ? "text-title" : "text-xl font-bold tracking-normal")}>
          {title}
        </h1>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {description && <p className="mt-1.5 text-[13px] leading-relaxed text-text-muted">{description}</p>}
    </div>
  );
}

/** Small caps section label: 12 px / 600 / letter-spacing 1.4 px / muted (README "Type"). */
export function SectionLabel({ children, as: Tag = "h2", className, id }: { children: ReactNode; as?: "h2" | "h3" | "p" | "div"; className?: string; id?: string }) {
  return (
    <Tag id={id} className={cn("section-label mb-2.5 mt-[22px]", className)}>
      {children}
    </Tag>
  );
}

/** Section title, 17 px / 700, with an optional action on the right ("See all"). */
export function SectionTitle({ children, action, className, id }: { children: ReactNode; action?: ReactNode; className?: string; id?: string }) {
  return (
    <div className={cn("mb-2.5 mt-6 flex items-baseline justify-between gap-3", className)}>
      <h2 id={id} className="text-section text-text">
        {children}
      </h2>
      {action}
    </div>
  );
}

/** A 36 px rounded square in accent-soft with a teal icon (settings rows, shortcuts). */
export function IconTile({ children, round = false, size = 36, tone = "accent", className }: { children: ReactNode; round?: boolean; size?: number; tone?: "accent" | "light" | "warning" | "deep"; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center [&_svg]:h-[18px] [&_svg]:w-[18px]",
        round ? "rounded-full" : "rounded-[12px]",
        tone === "accent" && "bg-accent/12 text-accent",
        tone === "light" && "bg-light/10 text-light",
        tone === "warning" && "bg-warning/14 text-warning",
        tone === "deep" && "bg-bg text-accent",
        className
      )}
      style={{ width: size, height: size }}
    >
      {children}
    </span>
  );
}
