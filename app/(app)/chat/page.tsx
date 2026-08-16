import { ChatList } from "@/components/chat/chat-list";

export default function ChatListPage() {
  return (
    <div className="mx-auto max-w-lg">
      <h1 className="px-4 pt-4 text-lg font-semibold text-text">Chats</h1>
      <ChatList />
    </div>
  );
}
