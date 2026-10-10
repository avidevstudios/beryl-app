import type { Metadata } from "next";
import { ChannelsPage } from "@/components/channels/channels-page";

export const metadata: Metadata = {
  title: "Channels",
  description: "Videos from channels you follow and channels to explore.",
};

export default function Channels() {
  return <ChannelsPage />;
}
