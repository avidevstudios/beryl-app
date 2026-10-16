"use client";

import { useState } from "react";
import { Music, Pause, Play } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { SearchField } from "@/components/ui/input";
import { Tabs } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonList } from "@/components/ui/skeleton";
import { useSongSearch, useTrendingSongs } from "@/hooks/use-songs";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useSongPreview } from "@/hooks/use-song-preview";
import { formatDuration, SONG_PREVIEW_SECONDS } from "@/lib/song-config";
import { cn } from "@/lib/utils";
import type { SongItem } from "@/types/api";

/** Where a preview starts: a third of the way in, where songs usually get going. */
export function previewStart(song: Pick<SongItem, "durationSeconds">): number {
  return Math.max(0, Math.min(song.durationSeconds - SONG_PREVIEW_SECONDS, Math.floor(song.durationSeconds / 3)));
}

export function SongCover({ song, size = 48 }: { song: Pick<SongItem, "coverUrl" | "title">; size?: number }) {
  return song.coverUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={song.coverUrl} alt="" className="shrink-0 rounded object-cover" style={{ width: size, height: size }} />
  ) : (
    <span aria-hidden="true" className="flex shrink-0 items-center justify-center rounded bg-surface-raised text-text-muted" style={{ width: size, height: size }}>
      <Music className="h-5 w-5" />
    </span>
  );
}

/**
 * Phase C-3: choose a song from Beryl's licensed library. Search by title or
 * artist, or pick from Trending. Each song has a short preview; one plays at
 * a time.
 */
export function SongPicker({ onSelect, onClose }: { onSelect: (song: SongItem) => void; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const [view, setView] = useState<"trending" | "all">("trending");
  const q = useDebouncedValue(search.trim(), 300);
  const searching = q.length > 0;
  const trending = useTrendingSongs(!searching && view === "trending");
  const results = useSongSearch(q, searching || view === "all");
  const list = searching || view === "all" ? (results.data?.items ?? []) : (trending.data?.items ?? []);
  const loading = searching || view === "all" ? results.isLoading : trending.isLoading;

  const preview = useSongPreview();
  const previewing = preview.playingId;

  return (
    <Dialog title="Add a song" description="Songs from Beryl's licensed library." onClose={onClose} className="sm:max-w-lg">
      <div className="flex flex-col gap-3">
        <SearchField label="Search songs or artists" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={80} />
        {!searching && (
          <Tabs
            label="Songs"
            variant="underline"
            value={view}
            onChange={setView}
            items={[
              { value: "trending", label: "Trending" },
              { value: "all", label: "All songs" },
            ]}
          />
        )}
        {loading ? (
          <SkeletonList rows={4} label="Loading songs" />
        ) : list.length === 0 ? (
          <EmptyState
            icon={<Music aria-hidden="true" />}
            title={searching ? "No songs found" : view === "trending" ? "Nothing trending yet" : "No songs yet"}
            description={searching ? "Try another title or artist." : view === "trending" ? "Look in All songs." : "Songs appear here once they're added to the library."}
          />
        ) : (
          <ul aria-label={searching ? "Search results" : view === "trending" ? "Trending songs" : "All songs"} className="flex flex-col">
            {list.map((song) => (
              <li key={song.songId} className="flex items-center gap-3 border-b-hairline border-border py-2">
                <button
                  type="button"
                  onClick={() => preview.toggle(song.songId, song.audioUrl, previewStart(song))}
                  aria-label={previewing === song.songId ? `Stop preview of ${song.title}` : `Preview ${song.title}`}
                  aria-pressed={previewing === song.songId}
                  className="relative shrink-0 overflow-hidden rounded"
                >
                  <SongCover song={song} />
                  <span
                    className={cn("absolute inset-0 flex items-center justify-center bg-black/40 text-white", previewing === song.songId ? "opacity-100" : "opacity-80")}
                  >
                    {previewing === song.songId ? (
                      <Pause className="h-5 w-5 fill-white" aria-hidden="true" />
                    ) : (
                      <Play className="h-5 w-5 fill-white" aria-hidden="true" />
                    )}
                  </span>
                </button>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-text">{song.title}</p>
                  <p className="truncate text-sm text-text-muted">
                    {song.artist} · {formatDuration(song.durationSeconds)}
                  </p>
                </div>
                <Button size="sm" variant="secondary" onClick={() => onSelect(song)} aria-label={`Use ${song.title}`}>
                  Use
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
