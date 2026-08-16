import { FollowList } from "@/components/follow/follow-list";

export default function FollowingPage({ params }: { params: { userId: string } }) {
  return (
    <div className="mx-auto max-w-lg">
      <h1 className="px-4 pt-4 text-lg font-semibold text-text">Following</h1>
      <FollowList userId={params.userId} kind="following" />
    </div>
  );
}
