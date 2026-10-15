import type { Metadata } from "next";
import { ChannelsFeed } from "@/components/channels/feed/channels-feed";

export const metadata: Metadata = {
  title: "Channels",
  description: "Short videos and photo posts from channels you follow and channels to explore.",
};

export default function Channels() {
  return <ChannelsFeed />;
}
