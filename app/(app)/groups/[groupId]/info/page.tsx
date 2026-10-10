import type { Metadata } from "next";
import { GroupInfoPanel } from "@/components/group/group-info-panel";

export const metadata: Metadata = {
  title: "Group info",
  description: "Members, settings and invite link for this group.",
};

export default function GroupInfoPage({ params }: { params: { groupId: string } }) {
  return <GroupInfoPanel groupId={params.groupId} />;
}
