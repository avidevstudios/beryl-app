import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/legal-page";
import { LEGAL_DOCUMENTS } from "@/lib/legal/documents";

export const metadata: Metadata = { title: "Terms of Service", description: LEGAL_DOCUMENTS.terms.summary };

/** Phase DOCS: public on both apps (a draft, pending legal review). */
export default function Page() {
  return <LegalPage doc={LEGAL_DOCUMENTS.terms} />;
}
