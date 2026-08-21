"use client";

import { useState, type FormEvent } from "react";
import { Send } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useTypingIndicator } from "@/hooks/use-typing-indicator";

interface MessageComposerProps {
  chatId: string;
  onSend: (text: string) => void;
  disabled?: boolean;
  disabledReason?: string;
  /** Overrides the typing-broadcast endpoint — defaults to the private-chat route. Group chat passes /api/groups/{groupId}/typing here instead. */
  typingEndpoint?: string;
}

export function MessageComposer({ chatId, onSend, disabled, disabledReason, typingEndpoint }: MessageComposerProps) {
  const [value, setValue] = useState("");
  const { notifyTyping, stopTyping } = useTypingIndicator(typingEndpoint ?? `/api/chats/${chatId}/typing`);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed || disabled) return;
    onSend(trimmed);
    setValue("");
    stopTyping();
  };

  if (disabled) {
    return (
      <div className="border-t border-border p-3 text-center text-sm text-text-muted">
        {disabledReason ?? "You can't message this person right now."}
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex items-center gap-2 border-t border-border p-3">
      <Input
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          if (e.target.value.length > 0) notifyTyping();
        }}
        placeholder="Type a message…"
        aria-label="Type a message"
        autoComplete="off"
      />
      <Button type="submit" size="icon" disabled={value.trim().length === 0} aria-label="Send message">
        <Send className="h-4 w-4" />
      </Button>
    </form>
  );
}
