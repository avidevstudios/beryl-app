import type { Metadata } from "next";
import { FollowList } from "@/components/follow/follow-list";

export const metadata: Metadata = {
  title: "Followers",
  description: "People who follow this person.",
};

export default async function FollowersPage(props: { params: Promise<{ userId: string }> }) {
  const params = await props.params;
  return (
    <div className="mx-auto max-w-lg">
      <h1 className="px-4 pt-4 text-lg font-semibold text-text">Followers</h1>
      <FollowList userId={params.userId} kind="followers" />
    </div>
  );
}
