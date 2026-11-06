import Link from "next/link";
import { LogoTile } from "@/components/brand/logo";
import { Notice } from "@/components/ui/notice";
import { LegalLinks } from "@/components/legal/legal-links";
import { BRAND } from "@/lib/brand";
import { LEGAL_CONTACT, LEGAL_DRAFT_NOTICE, LEGAL_UPDATED, type LegalDocument } from "@/lib/legal/documents";

/**
 * Phase DOCS: one legal document as a plain, readable page: the draft
 * notice first, a contents list, then the sections. Public (no sign-in),
 * the same on Beryl and BitKorra apart from the name at the top.
 */
export function LegalPage({ doc }: { doc: LegalDocument }) {
  return (
    <div className="min-h-dvh bg-bg text-text">
      <header className="mx-auto flex max-w-3xl items-center justify-between px-gutter py-5">
        <Link href="/" className="flex items-center gap-3" aria-label={`${BRAND.name} home`}>
          <LogoTile size={32} />
          <span className="font-display text-lg font-medium">{BRAND.name}</span>
        </Link>
      </header>
      <main className="mx-auto max-w-3xl px-gutter pb-16">
        <Notice tone="warning" title="Draft, pending legal review">
          {LEGAL_DRAFT_NOTICE.replace(/^Draft, pending legal review\. /, "")}
        </Notice>
        <h1 className="mt-6 font-display text-[32px] font-medium leading-tight">{doc.title}</h1>
        <p className="mt-2 text-sm text-text-muted">
          Beryl and BitKorra. Last updated {LEGAL_UPDATED}.
        </p>
        <p className="mt-4 text-text">{doc.summary}</p>
        <nav aria-label="Contents" className="mt-6 border-y-hairline border-border py-4">
          <ol className="flex flex-col gap-1 text-sm">
            {doc.sections.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className="text-accent-text hover:underline">
                  {s.heading}
                </a>
              </li>
            ))}
          </ol>
        </nav>
        {doc.sections.map((s) => (
          <section key={s.id} id={s.id} aria-labelledby={`${s.id}-title`} className="mt-8 scroll-mt-6">
            <h2 id={`${s.id}-title`} className="font-display text-xl font-medium">
              {s.heading}
            </h2>
            {s.body.map((b, i) =>
              typeof b === "string" ? (
                <p key={i} className="mt-3 leading-relaxed text-text">
                  {b}
                </p>
              ) : (
                <ul key={i} className="mt-3 flex list-disc flex-col gap-2 pl-5 leading-relaxed text-text">
                  {b.list.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              )
            )}
          </section>
        ))}
        <p className="mt-10 text-sm text-text-muted">
          Questions: <a href={`mailto:${LEGAL_CONTACT}`} className="text-accent-text hover:underline">{LEGAL_CONTACT}</a>
        </p>
      </main>
      <footer className="border-t-hairline border-border">
        <div className="mx-auto max-w-3xl px-gutter py-6">
          <LegalLinks />
        </div>
      </footer>
    </div>
  );
}
