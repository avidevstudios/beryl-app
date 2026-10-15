import Image from "next/image";
import { cn } from "@/lib/utils";

/** 32 for compact rows, then the spec's 40 / 44 / 48 / 96. */
export type AvatarSize = "sm" | "md" | "nav" | "lg" | "xl";

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: AvatarSize;
  online?: boolean | null;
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
 * Phase D-1: photo or initials (on the raised surface, in --text) in a full
 * circle; optional presence dot: 12 px, --success when online, with a 2 px ring
 * in the page colour.
 */
export function Avatar({ src, name, size = "md", online, className }: AvatarProps) {
  const px = SIZE_PX[size];
  const dot = size === "xl" ? 20 : size === "sm" ? 10 : 12;

  return (
    <span className={cn("relative inline-block shrink-0", className)} style={{ width: px, height: px }}>
      {src ? (
        <Image src={src} alt={name} width={px} height={px} className="h-full w-full rounded-full object-cover" unoptimized />
      ) : (
        <span
          className="flex h-full w-full items-center justify-center rounded-full bg-surface-raised font-medium text-text"
          style={{ fontSize: Math.max(12, Math.round(px * 0.36)) }}
          role="img"
          aria-label={name}
        >
          <span aria-hidden="true">{initialsFor(name)}</span>
        </span>
      )}
      {online !== undefined && online !== null && (
        <span
          className={cn("absolute bottom-0 right-0 rounded-full ring-2 ring-bg", online ? "bg-success" : "bg-border-control")}
          style={{ width: dot, height: dot }}
          role="img"
          aria-label={online ? "Online" : "Offline"}
        />
      )}
    </span>
  );
}
