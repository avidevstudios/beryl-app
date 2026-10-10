import type { Metadata } from "next";
import { GroupChatWindow } from "@/components/group/group-chat-window";

export const metadata: Metadata = {
  title: "Group",
  description: "A group conversation.",
};

export default function GroupChatPage({ params }: { params: { groupId: string } }) {
  return <GroupChatWindow groupId={params.groupId} />;
}
