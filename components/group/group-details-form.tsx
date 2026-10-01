"use client";

import { useState, type FormEvent } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

interface GroupDetailsFormProps {
  name: string;
  description: string | null;
  onSave: (input: { name: string; description: string }) => void;
  onCancel: () => void;
  isSaving?: boolean;
}

/** Phase 8 — edit group name + description (PATCH /api/groups/[groupId] via useUpdateGroup). */
export function GroupDetailsForm({ name, description, onSave, onCancel, isSaving }: GroupDetailsFormProps) {
  const [draftName, setDraftName] = useState(name);
  const [draftDescription, setDraftDescription] = useState(description ?? "");

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = draftName.trim();
    if (!trimmed) return;
    onSave({ name: trimmed, description: draftDescription.trim() });
  };

  return (
    <form onSubmit={handleSubmit} className="flex w-full flex-col gap-2 text-left">
      <label htmlFor="group-name" className="text-sm font-medium text-text">
        Group name
      </label>
      <Input id="group-name" required maxLength={100} value={draftName} onChange={(e) => setDraftName(e.target.value)} />
      <label htmlFor="group-description" className="text-sm font-medium text-text">
        Description <span className="font-normal text-text-muted">(optional)</span>
      </label>
      <Input
        id="group-description"
        maxLength={500}
        value={draftDescription}
        onChange={(e) => setDraftDescription(e.target.value)}
      />
      <div className="mt-1 flex gap-2">
        <Button type="submit" size="sm" disabled={isSaving || !draftName.trim()}>
          {isSaving && <Spinner />}
          Save
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
