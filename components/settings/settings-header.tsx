import Link from "next/link";
import { ChevronLeft } from "lucide-react";

/** Phase 14 — title row for a settings section, with a way back to Settings. */
export function SettingsHeader({ title, description }: { title: string; description?: string }) {
  return (
    <div className="mb-4">
      <Link href="/settings" className="inline-flex items-center gap-1 text-sm text-text-muted hover:text-text">
        <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Settings
      </Link>
      <h1 className="mt-2 text-lg font-semibold text-text">{title}</h1>
      {description && <p className="text-sm text-text-muted">{description}</p>}
    </div>
  );
}
