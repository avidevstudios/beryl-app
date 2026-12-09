import Image from "next/image";
import { cn } from "@/lib/utils";

/** 32 for compact rows, then the spec's 40 / 44 / 48 / 96. */
export type AvatarSize = "sm" | "md" | "nav" | "lg" | "xl";

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: AvatarSize;
  online?: boolean | null;
  /** Phase UI: the teal status ring (new status, or someone online in a chat header). */
  ring?: boolean;
  className?: string;
}

const SIZE_PX: Record<AvatarSize, number> = {
  sm: 32,
  md: 40,
  nav: 44,
  lg: 48,
  xl: 96,
};

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

/**
 * Phase UI: photo or initials (pale #CCEDF2 on deep teal, 700) in a full
 * circle; an optional teal ring (2 px gap in the page colour, then 2 px teal)
 * and an optional presence dot: teal when online, with a ring in the page colour.
 */
export function Avatar({ src, name, size = "md", online, ring, className }: AvatarProps) {
  const px = SIZE_PX[size];
  const dot = size === "xl" ? 20 : size === "sm" ? 10 : 12;

  return (
    <span className={cn("relative inline-block shrink-0 rounded-full", ring && "status-ring", className)} style={{ width: px, height: px }}>
      {src ? (
        <Image src={src} alt={name} width={px} height={px} className="h-full w-full rounded-full object-cover" unoptimized />
      ) : (
        <span
          className="flex h-full w-full items-center justify-center rounded-full bg-avatar font-bold text-light"
          style={{ fontSize: Math.max(11, Math.round(px * 0.31)) }}
          role="img"
          aria-label={name}
        >
          <span aria-hidden="true">{initialsFor(name)}</span>
        </span>
      )}
      {online !== undefined && online !== null && (
        <span
          className={cn("absolute bottom-0 right-0 rounded-full ring-2 ring-bg", online ? "bg-accent" : "bg-text-muted")}
          style={{ width: dot, height: dot }}
          role="img"
          aria-label={online ? "Online" : "Offline"}
        />
      )}
    </span>
  );
}
