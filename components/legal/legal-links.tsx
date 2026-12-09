import Link from "next/link";
import { LEGAL_LINK_TEXT, LEGAL_PATHS, type LegalSlug } from "@/lib/legal/documents";
import { cn } from "@/lib/utils";

/** Phase DOCS: the Privacy Policy, Terms of Service and Risk notice, for footers on both apps. */
export function LegalLinks({ className }: { className?: string }) {
  return (
    <nav aria-label="Legal" className={cn("flex flex-wrap gap-x-4 gap-y-1 text-sm text-text-muted", className)}>
      {(Object.keys(LEGAL_PATHS) as LegalSlug[]).map((slug) => (
        <Link key={slug} href={LEGAL_PATHS[slug]} className="hover:text-text hover:underline">
          {LEGAL_LINK_TEXT[slug]}
        </Link>
      ))}
    </nav>
  );
}

/** Phase DOCS: the line under "Finish" and "Try the demo": making an account means agreeing. */
export function ConsentLine({ action, className }: { action: string; className?: string }) {
  return (
    <p className={cn("text-xs leading-relaxed text-text-muted", className)}>
      By {action} you agree to the{" "}
      <Link href={LEGAL_PATHS.terms} className="font-medium text-accent-text hover:text-accent-hover">
        Terms of Service
      </Link>{" "}
      and confirm you&apos;ve read the{" "}
      <Link href={LEGAL_PATHS.privacy} className="font-medium text-accent-text hover:text-accent-hover">
        Privacy Policy
      </Link>{" "}
      and the{" "}
      <Link href={LEGAL_PATHS.risk} className="font-medium text-accent-text hover:text-accent-hover">
        Risk notice
      </Link>
      .
    </p>
  );
}
