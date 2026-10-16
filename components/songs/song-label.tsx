import Link from "next/link";
import { Music } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PostSong } from "@/types/api";

/**
 * Phase C-3: the song under a post or status: "Title · Artist" linking to the
 * song's page, or "Original sound" when there's no song (or it was turned off).
 * Used on the dark media views.
 */
export function SongLabel({ song, className, linked = true }: { song: PostSong | null | undefined; className?: string; linked?: boolean }) {
  const content = (
    <>
      <Music className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="truncate">{song ? `${song.title} · ${song.artist}` : "Original sound"}</span>
    </>
  );
  const cls = cn("inline-flex max-w-full items-center gap-1.5 text-sm text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]", className);
  return song && linked ? (
    <Link
      href={`/channels/song/${song.songId}`}
      className={cn(cls, "pointer-events-auto hover:underline")}
      aria-label={`Song: ${song.title} by ${song.artist}. Open the song`}
    >
      {content}
    </Link>
  ) : (
    <span className={cls} aria-label={song ? `Song: ${song.title} by ${song.artist}` : "Original sound"}>
      {content}
    </span>
  );
}
