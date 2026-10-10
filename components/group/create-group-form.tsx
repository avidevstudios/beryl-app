"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { MemberPicker } from "@/components/group/member-picker";
import { useCreateGroup } from "@/hooks/use-group-mutations";
import { useCurrentUser } from "@/hooks/use-current-user";

export function CreateGroupForm() {
  const router = useRouter();
  const { data: currentUser } = useCurrentUser();
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [formError, setFormError] = useState<string | null>(null);
  const createMutation = useCreateGroup();

  const toggleMember = (userId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmed = name.trim();
    if (!trimmed) return;

    createMutation.mutate(
      { name: trimmed, memberIds: Array.from(selected) },
      {
        onSuccess: (result) => router.push(`/groups/${result.groupId}`),
        onError: () => setFormError("Couldn't create the group. Try again."),
      }
    );
  };

  if (!currentUser) {
    return (
      <div className="flex justify-center py-10">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="mx-auto flex max-w-lg flex-col gap-4 px-4 py-6">
      <h1 className="text-lg font-semibold text-text">New group</h1>
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Group name"
        aria-label="Group name"
        autoFocus
        required
      />
      <div>
        <p className="mb-2 text-sm font-medium text-text">Add members ({selected.size} selected)</p>
        <MemberPicker currentUserId={currentUser.user.userId} selected={selected} onToggle={toggleMember} />
      </div>
      {formError && <p role="alert" className="text-sm text-error">{formError}</p>}
      <Button type="submit" disabled={!name.trim() || createMutation.isPending}>
        {createMutation.isPending && <Spinner />}
        Create group
      </Button>
    </form>
  );
}
