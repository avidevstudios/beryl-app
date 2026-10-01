"use client";

import { useState, type FormEvent } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Avatar } from "@/components/ui/avatar";
import { useCreateChannel } from "@/hooks/use-channel-profile";
import { ApiError } from "@/lib/api-client";

interface ChannelSetupFormProps {
  defaultUsername: string;
  defaultDisplayName: string;
  avatarUrl?: string | null;
  onCreated?: (channelUsername: string) => void;
  onSkip?: () => void;
  submitLabel?: string;
}

/**
 * Phase 8 — "Setup Channel Profile" (docs/design mockup-3, onboarding).
 * UI for the existing POST /api/channel/create. A channel is what username
 * search finds (docs/architecture.md §1), so creating one makes the user
 * discoverable by username.
 */
export function ChannelSetupForm({
  defaultUsername,
  defaultDisplayName,
  avatarUrl,
  onCreated,
  onSkip,
  submitLabel = "Create channel",
}: ChannelSetupFormProps) {
  const [username, setUsername] = useState(defaultUsername);
  const [displayName, setDisplayName] = useState(defaultDisplayName);
  const [bio, setBio] = useState("");
  const [error, setError] = useState<string | null>(null);
  const createChannel = useCreateChannel();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const result = await createChannel.mutateAsync({
        username: username.trim().toLowerCase(),
        displayName: displayName.trim(),
        ...(bio.trim() ? { bio: bio.trim() } : {}),
      });
      onCreated?.(result.channelProfile.username);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't create your channel.");
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3">
      <div className="flex justify-center">
        <Avatar src={avatarUrl} name={displayName || defaultDisplayName} size="xl" />
      </div>
      <p className="text-center text-sm text-text-muted">This is how others see you when they search your username.</p>

      <label htmlFor="channel-display-name" className="text-sm font-medium text-text">
        Display name
      </label>
      <Input
        id="channel-display-name"
        required
        maxLength={60}
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
      />

      <label htmlFor="channel-username" className="text-sm font-medium text-text">
        Channel username
      </label>
      <Input
        id="channel-username"
        required
        maxLength={24}
        value={username}
        onChange={(e) => setUsername(e.target.value.toLowerCase())}
        placeholder="john.doe"
      />

      <label htmlFor="channel-bio" className="text-sm font-medium text-text">
        Bio <span className="font-normal text-text-muted">(optional)</span>
      </label>
      <Input
        id="channel-bio"
        maxLength={160}
        value={bio}
        onChange={(e) => setBio(e.target.value)}
        placeholder="Add a short bio…"
      />

      {error && (
        <p className="text-sm text-error" role="alert">
          {error}
        </p>
      )}
      <Button type="submit" disabled={createChannel.isPending || !username.trim() || !displayName.trim()}>
        {createChannel.isPending && <Spinner />}
        {submitLabel}
      </Button>
      {onSkip && (
        <button type="button" className="text-sm text-text-muted underline" onClick={onSkip}>
          Skip for now
        </button>
      )}
    </form>
  );
}
