import type { Metadata } from "next";
import { CommunityHome } from "@/components/community/community-home";

export const metadata: Metadata = {
  title: "Community",
  description: "Posts from your communities, and communities to join.",
};

export default function CommunityPage() {
  return <CommunityHome />;
}
