import { GroupInfoPanel } from "@/components/group/group-info-panel";

export default function GroupInfoPage({ params }: { params: { groupId: string } }) {
  return <GroupInfoPanel groupId={params.groupId} />;
}
