import Link from "next/link";
import { useId, type ReactNode } from "react";
import { ChevronRight, ExternalLink } from "lucide-react";
import { IconTile } from "@/components/ui/top-bar";
import { cn } from "@/lib/utils";

interface NavRowProps {
  icon?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  href?: string;
  onClick?: () => void;
  /** Right side instead of the chevron: a switch, a word ("Active"), a count. */
  trailing?: ReactNode;
  /** Opens another site: a link with target _blank and an external icon instead of the chevron. */
  external?: boolean;
  tone?: "default" | "danger";
  className?: string;
}

/**
 * Phase UI: a row inside a card list (Settings, Security, Wallet designs): an
 * icon tile, a 15 / 600 title with a 12 px muted line, a chevron. At least
 * 56 px tall. Put several inside a `.card-list`.
 */
export function NavRow({ icon, title, subtitle, href, onClick, trailing, external, tone = "default", className }: NavRowProps) {
  // Named by the title, described by the subtitle, so "Show recovery phrase" is the row's name.
  const id = useId();
  const a11y = { "aria-labelledby": `${id}-t`, "aria-describedby": subtitle ? `${id}-s` : undefined };
  const body = (
    <>
      {icon && <IconTile>{icon}</IconTile>}
      <span className="min-w-0 flex-1">
        <span id={`${id}-t`} className={cn("block text-[15px] font-semibold", tone === "danger" ? "text-danger" : "text-text")}>
          {title}
          {external && <span className="sr-only"> (opens in a new tab)</span>}
        </span>
        {subtitle && (
          <span id={`${id}-s`} className="block text-xs text-text-muted">
            {subtitle}
          </span>
        )}
      </span>
      {trailing ??
        (external ? (
          <ExternalLink className="h-[18px] w-[18px] shrink-0 text-text-muted" aria-hidden="true" />
        ) : (
          (href || onClick) && <ChevronRight className="h-[18px] w-[18px] shrink-0 text-text-muted" aria-hidden="true" />
        ))}
    </>
  );
  const cls = cn("flex min-h-[60px] w-full items-center gap-3 py-3 text-left text-text", className);
  if (href) {
    return external ? (
      <a href={href} target="_blank" rel="noopener noreferrer" className={cls} {...a11y}>
        {body}
      </a>
    ) : (
      <Link href={href} className={cls} {...a11y}>
        {body}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cls} {...a11y}>
        {body}
      </button>
    );
  }
  return <div className={cls}>{body}</div>;
}
