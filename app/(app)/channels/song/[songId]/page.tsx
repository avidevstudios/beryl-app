"use client";

import { use } from "react";
import { SongPageView } from "@/components/songs/song-page";

/** Phase C-3: a song's page: the song, and the posts that use it. */
export default function SongRoute(props: { params: Promise<{ songId: string }> }) {
  const { songId } = use(props.params);
  return <SongPageView songId={songId} />;
}
