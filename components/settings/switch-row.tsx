"use client";

import { useId } from "react";
import { Switch } from "@/components/ui/switch";

interface SwitchRowProps {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

/** Phase 14 — an on/off setting (same switch as the desktop notifications toggle). */
export function SwitchRow({ label, description, checked, onChange, disabled }: SwitchRowProps) {
  const descriptionId = useId();
  return (
    <div className="flex min-h-tap items-center justify-between gap-3 py-2">
      <div className="text-sm">
        <p className="font-medium text-text">{label}</p>
        {description && (
          <p id={descriptionId} className="text-text-muted">
            {description}
          </p>
        )}
      </div>
      <Switch checked={checked} onChange={onChange} label={label} describedBy={description ? descriptionId : undefined} disabled={disabled} />
    </div>
  );
}
