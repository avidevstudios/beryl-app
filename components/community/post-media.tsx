import type { CommunityPostItem } from "@/types/api";
import { cn } from "@/lib/utils";

/** Phase C-2: a post's photos (a grid of 1 to 4, like X) or its short video. */
export function PostMedia({
  media,
  authorName,
}: {
  media: NonNullable<CommunityPostItem["media"]>;
  authorName: string;
}) {
  if (media.kind === "video") {
    const video = media.items[0]!;
    return (
      <video
        src={video.url}
        controls
        playsInline
        preload="metadata"
        className="mt-2 max-h-[510px] w-full rounded-card border-hairline border-border bg-black"
        aria-label={`Video by ${authorName}`}
      >
        <track kind="captions" />
      </video>
    );
  }
  const count = media.items.length;
  return (
    <div
      className={cn(
        "mt-2 grid gap-0.5 overflow-hidden rounded-card border-hairline border-border",
        count === 1 ? "grid-cols-1" : "grid-cols-2",
        count > 2 && "grid-rows-2",
        count > 1 ? "aspect-[16/9]" : "",
      )}
    >
      {media.items.map((item, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={item.url}
          src={item.url}
          alt={`Photo ${i + 1} of ${count} by ${authorName}`}
          loading="lazy"
          className={cn(
            "h-full w-full bg-surface-raised object-cover",
            count === 1 && "max-h-[510px] object-contain",
            count === 3 && i === 0 && "row-span-2",
          )}
        />
      ))}
    </div>
  );
}
