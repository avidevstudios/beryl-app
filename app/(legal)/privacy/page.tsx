import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/legal-page";
import { LEGAL_DOCUMENTS } from "@/lib/legal/documents";

export const metadata: Metadata = { title: "Privacy Policy", description: LEGAL_DOCUMENTS.privacy.summary };

/** Phase DOCS: public on both apps (a draft, pending legal review). */
export default function Page() {
  return <LegalPage doc={LEGAL_DOCUMENTS.privacy} />;
}
