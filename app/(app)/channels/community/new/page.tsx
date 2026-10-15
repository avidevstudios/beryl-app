import type { Metadata } from "next";
import { CreateCommunity } from "@/components/community/create-community";

export const metadata: Metadata = {
  title: "Create a community",
  description: "Start a community on Beryl.",
};

export default function NewCommunityPage() {
  return <CreateCommunity />;
}
