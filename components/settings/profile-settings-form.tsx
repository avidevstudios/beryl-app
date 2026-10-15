"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface ProfileSettingsFormProps {
  /** Shown above the fields, e.g. "Display name" vs "Channel name". */
  nameLabel: string;
  initialName: string;
  initialBio: string;
  onSave: (values: { name: string; bio: string }) => void;
  isSaving?: boolean;
  error?: string | null;
  saved?: boolean;
  idPrefix: string;
}

/** Phase 14 — name + bio (personal profile or channel). Presentational; the server validates again. */
export function ProfileSettingsForm({ nameLabel, initialName, initialBio, onSave, isSaving, error, saved, idPrefix }: ProfileSettingsFormProps) {
  const [name, setName] = useState(initialName);
  const [bio, setBio] = useState(initialBio);
  useEffect(() => setName(initialName), [initialName]);
  useEffect(() => setBio(initialBio), [initialBio]);

  const changed = name.trim() !== initialName || bio.trim() !== initialBio;
  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !changed) return;
    onSave({ name: name.trim(), bio: bio.trim() });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-2">
      <label htmlFor={`${idPrefix}-name`} className="text-sm font-medium text-text">
        {nameLabel}
      </label>
      <Input id={`${idPrefix}-name`} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      <label htmlFor={`${idPrefix}-bio`} className="text-sm font-medium text-text">
        Bio
      </label>
      <textarea
        id={`${idPrefix}-bio`}
        maxLength={160}
        rows={3}
        value={bio}
        onChange={(e) => setBio(e.target.value)}
        className="w-full rounded border-hairline border-border-control bg-surface px-3 py-2 text-base text-text placeholder:text-text-muted focus-visible:border-accent-text sm:text-sm"
      />
      <p className="text-right text-xs text-text-muted">{bio.length}/160</p>
      {error && (
        <p className="text-sm text-error" role="alert">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" disabled={!changed || !name.trim() || isSaving}>
          {isSaving ? "Saving…" : "Save"}
        </Button>
        <span role="status" className="text-sm text-success">
          {saved && !changed ? "Saved" : null}
        </span>
      </div>
    </form>
  );
}
