import type { Metadata } from "next";
import { GroupChatWindow } from "@/components/group/group-chat-window";

export const metadata: Metadata = {
  title: "Group",
  description: "A group conversation.",
};

export default async function GroupChatPage(props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  return <GroupChatWindow groupId={params.groupId} />;
}
