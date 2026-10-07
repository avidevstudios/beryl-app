"use client";

export interface Choice<T extends string> {
  value: T;
  label: string;
  description?: string;
}

interface ChoiceListProps<T extends string> {
  name: string;
  legend: string;
  hint?: string;
  value: T;
  choices: Choice<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
}

/** Phase 14 — a labelled set of radio options, one per row. */
export function ChoiceList<T extends string>({ name, legend, hint, value, choices, onChange, disabled }: ChoiceListProps<T>) {
  return (
    <fieldset className="rounded-lg border border-border bg-surface p-3" disabled={disabled}>
      <legend className="px-1 text-sm font-medium text-text">{legend}</legend>
      {hint && <p className="mb-2 px-1 text-xs text-text-muted">{hint}</p>}
      <div className="flex flex-col">
        {choices.map((choice) => (
          <label key={choice.value} className="flex cursor-pointer items-start gap-3 rounded px-1 py-2 hover:bg-surface-elevated">
            <input
              type="radio"
              name={name}
              value={choice.value}
              checked={value === choice.value}
              onChange={() => onChange(choice.value)}
              className="mt-1 accent-[hsl(var(--primary))]"
            />
            <span className="text-sm">
              <span className="block text-text">{choice.label}</span>
              {choice.description && <span className="block text-xs text-text-muted">{choice.description}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
