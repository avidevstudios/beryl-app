"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { SongItem, SongPage, VideoPage } from "@/types/api";

// Phase C-3: the song library.

export function useSongSearch(q: string, enabled = true) {
  return useQuery({
    queryKey: ["songs", "search", q],
    queryFn: () => api.get<SongPage>(`/api/songs${q ? `?q=${encodeURIComponent(q)}` : ""}`),
    enabled,
  });
}

export function useTrendingSongs(enabled = true) {
  return useQuery({ queryKey: ["songs", "trending"], queryFn: () => api.get<{ items: SongItem[] }>("/api/songs/trending"), enabled });
}

/** A song and the Channels posts that use it. */
export function useSongPage(songId: string) {
  return useInfiniteQuery({
    queryKey: ["songs", "page", songId],
    queryFn: ({ pageParam }: { pageParam: string | null }) =>
      api.get<{ song: SongItem; posts: VideoPage }>(`/api/songs/${songId}${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.posts.nextCursor,
    retry: false,
  });
}
