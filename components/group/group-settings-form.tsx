"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { GroupInfo } from "@/types/api";

type Permissions = GroupInfo["permissions"];
type Audience = "all" | "admins";

interface GroupSettingsFormProps {
  permissions: Permissions;
  onSave: (permissions: Permissions) => void;
  isSaving?: boolean;
}

const POLICY_FIELDS: { key: "whoCanSendMessages" | "whoCanChangeInfo" | "whoCanAddMembers"; label: string }[] = [
  { key: "whoCanSendMessages", label: "Who can send messages" },
  { key: "whoCanChangeInfo", label: "Who can change group info" },
  { key: "whoCanAddMembers", label: "Who can add members" },
];

/**
 * Phase 8 — "Admin settings" (docs/design mockup-3, group admin & settings).
 * Presentational: edits a copy of the group's permissions and hands the
 * whole object to onSave. Rendered only for admins; the server enforces
 * canChangeGroupSettings regardless.
 */
export function GroupSettingsForm({ permissions, onSave, isSaving }: GroupSettingsFormProps) {
  const [draft, setDraft] = useState<Permissions>(permissions);
  useEffect(() => setDraft(permissions), [permissions]);

  const changed = (Object.keys(permissions) as (keyof Permissions)[]).some((k) => draft[k] !== permissions[k]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (changed) onSave(draft);
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" aria-label="Group settings">
      {POLICY_FIELDS.map(({ key, label }) => (
        <fieldset key={key} className="flex items-center justify-between gap-3">
          <legend className="sr-only">{label}</legend>
          <span className="text-sm text-text" aria-hidden="true">
            {label}
          </span>
          <div className="flex rounded border border-border p-0.5 text-sm">
            {(["all", "admins"] as Audience[]).map((value) => (
              <label
                key={value}
                className={
                  draft[key] === value
                    ? "cursor-pointer rounded bg-primary px-3 py-1 text-primary-foreground"
                    : "cursor-pointer rounded px-3 py-1 text-text-muted hover:text-text"
                }
              >
                <input
                  type="radio"
                  name={key}
                  value={value}
                  checked={draft[key] === value}
                  onChange={() => setDraft((d) => ({ ...d, [key]: value }))}
                  className="sr-only"
                  aria-label={`${label}: ${value === "all" ? "All members" : "Admins only"}`}
                />
                {value === "all" ? "All members" : "Admins only"}
              </label>
            ))}
          </div>
        </fieldset>
      ))}

      <label className="flex items-center justify-between gap-3 text-sm text-text">
        <span>
          Approve new members
          <span className="block text-xs text-text-muted">
            People joining by link, or added by a non-admin, wait for an admin to approve them.
          </span>
        </span>
        <input
          type="checkbox"
          checked={draft.approveNewMembers}
          onChange={(e) => setDraft((d) => ({ ...d, approveNewMembers: e.target.checked }))}
          className="h-4 w-4 accent-[hsl(var(--primary))]"
          aria-label="Approve new members"
        />
      </label>

      <Button type="submit" disabled={!changed || isSaving}>
        {isSaving && <Spinner />}
        Save settings
      </Button>
    </form>
  );
}
