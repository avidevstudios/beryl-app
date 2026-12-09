import { cn } from "@/lib/utils";

/** Phase C-2: a community's avatar: its image, or its initials on a rounded square (communities are squares, people are circles). */
export function CommunityAvatar({
  community,
  size = 48,
  className,
}: {
  community: { name: string; avatarUrl: string | null };
  size?: number;
  className?: string;
}) {
  const initials = community.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return community.avatarUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={community.avatarUrl}
      alt=""
      width={size}
      height={size}
      className={cn("shrink-0 rounded-[16px] object-cover", className)}
      style={{ width: size, height: size }}
    />
  ) : (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-[16px] bg-avatar font-extrabold text-light",
        className,
      )}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(12, Math.round(size * 0.36)),
      }}
    >
      {initials || "C"}
    </span>
  );
}
