import Image from "next/image";
import { cn } from "@/lib/utils";

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: "sm" | "md" | "lg" | "xl";
  online?: boolean | null;
  className?: string;
}

const SIZE_PX: Record<NonNullable<AvatarProps["size"]>, number> = {
  sm: 32,
  md: 40,
  lg: 56,
  xl: 96,
};

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

export function Avatar({ src, name, size = "md", online, className }: AvatarProps) {
  const px = SIZE_PX[size];

  return (
    <span className={cn("relative inline-block shrink-0", className)} style={{ width: px, height: px }}>
      {src ? (
        <Image
          src={src}
          alt={name}
          width={px}
          height={px}
          className="h-full w-full rounded-full object-cover"
          unoptimized
        />
      ) : (
        <span
          className="flex h-full w-full items-center justify-center rounded-full bg-primary/15 font-semibold text-primary"
          style={{ fontSize: px * 0.38 }}
          aria-label={name}
        >
          {initialsFor(name)}
        </span>
      )}
      {online !== undefined && online !== null && (
        <span
          className={cn(
            "absolute bottom-0 right-0 rounded-full ring-2 ring-background",
            online ? "bg-success" : "bg-text-muted"
          )}
          style={{ width: px * 0.28, height: px * 0.28 }}
          aria-label={online ? "Online" : "Offline"}
        />
      )}
    </span>
  );
}
