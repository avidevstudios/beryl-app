"use client";

import { ChoiceList, type Choice } from "@/components/settings/choice-list";
import type { CurrentUser } from "@/types/api";

type Privacy = CurrentUser["privacy"];

export interface PrivacyChanges {
  whoCanMessage?: Privacy["whoCanMessage"];
  whoCanSeeLastSeen?: "everyone" | "nobody";
  whoCanSeeStatus?: "everyone" | "friends";
  findByPhone?: Privacy["findByPhone"];
}

const MESSAGE_CHOICES: Choice<Privacy["whoCanMessage"]>[] = [
  { value: "friends", label: "Friends only", description: "People you follow who follow you back." },
  { value: "contacts", label: "Friends and people you already chat with" },
  { value: "everyone", label: "Everyone" },
];

// Presence is never shown to strangers: "everyone" and "contacts" both mean friends + chats on the server.
const LAST_SEEN_CHOICES: Choice<"everyone" | "nobody">[] = [
  { value: "everyone", label: "Friends and people you chat with" },
  { value: "nobody", label: "Nobody", description: "No one sees when you're online or when you were last here." },
];

// The server's default audience: "everyone" → followers, anything else → friends (status.service defaultAudienceFor).
const STATUS_CHOICES: Choice<"everyone" | "friends">[] = [
  { value: "friends", label: "Friends" },
  { value: "everyone", label: "Followers", description: "Everyone who follows you." },
];

const PHONE_CHOICES: Choice<Privacy["findByPhone"]>[] = [
  { value: "everyone", label: "Everyone" },
  { value: "contacts", label: "Friends and people you chat with" },
  { value: "nobody", label: "Nobody" },
];

interface PrivacySettingsFormProps {
  privacy: Privacy;
  onChange: (changes: PrivacyChanges) => void;
  disabled?: boolean;
}

/**
 * Phase 14 — Settings → Privacy. Only the settings the server enforces
 * (relationship.service.ts, status.service.ts, search). Each change is
 * saved on its own; blocks always win over every one of these.
 */
export function PrivacySettingsForm({ privacy, onChange, disabled }: PrivacySettingsFormProps) {
  return (
    <div className="flex flex-col gap-3">
      <ChoiceList
        name="whoCanMessage"
        legend="Who can message and call me"
        value={privacy.whoCanMessage}
        choices={MESSAGE_CHOICES}
        onChange={(whoCanMessage) => onChange({ whoCanMessage })}
        disabled={disabled}
      />
      <ChoiceList
        name="whoCanSeeLastSeen"
        legend="Who can see when I'm online and last seen"
        value={privacy.whoCanSeeLastSeen === "nobody" ? "nobody" : "everyone"}
        choices={LAST_SEEN_CHOICES}
        onChange={(whoCanSeeLastSeen) => onChange({ whoCanSeeLastSeen })}
        disabled={disabled}
      />
      <ChoiceList
        name="whoCanSeeStatus"
        legend="Default audience for my status"
        hint="You can still pick an audience for each status when you post it."
        value={privacy.whoCanSeeStatus === "everyone" ? "everyone" : "friends"}
        choices={STATUS_CHOICES}
        onChange={(whoCanSeeStatus) => onChange({ whoCanSeeStatus })}
        disabled={disabled}
      />
      <ChoiceList
        name="findByPhone"
        legend="Who can find me by my phone number"
        value={privacy.findByPhone}
        choices={PHONE_CHOICES}
        onChange={(findByPhone) => onChange({ findByPhone })}
        disabled={disabled}
      />
    </div>
  );
}
