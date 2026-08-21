import { GroupChatWindow } from "@/components/group/group-chat-window";

export default function GroupChatPage({ params }: { params: { groupId: string } }) {
  return <GroupChatWindow groupId={params.groupId} />;
}
