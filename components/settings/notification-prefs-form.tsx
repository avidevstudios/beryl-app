"use client";

import { SwitchRow } from "@/components/settings/switch-row";
import { NOTIFICATION_PREF_KEYS, NOTIFICATION_PREF_LABELS, type NotificationPrefs } from "@/lib/notification-prefs";

interface NotificationPrefsFormProps {
  prefs: NotificationPrefs;
  onChange: (changes: Partial<NotificationPrefs>) => void;
  disabled?: boolean;
}

/** Phase 14 — one switch per notification type. Off means no notification and no popup for that type. */
export function NotificationPrefsForm({ prefs, onChange, disabled }: NotificationPrefsFormProps) {
  return (
    <div className="flex flex-col divide-y divide-border">
      {NOTIFICATION_PREF_KEYS.map((key) => (
        <SwitchRow
          key={key}
          label={NOTIFICATION_PREF_LABELS[key].title}
          description={NOTIFICATION_PREF_LABELS[key].description}
          checked={prefs[key]}
          onChange={(checked) => onChange({ [key]: checked })}
          disabled={disabled}
        />
      ))}
    </div>
  );
}
