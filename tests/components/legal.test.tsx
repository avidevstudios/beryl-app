import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LegalPage } from "@/components/legal/legal-page";
import { ConsentLine, LegalLinks } from "@/components/legal/legal-links";
import { documentText, LEGAL_CONTACT, LEGAL_DOCUMENTS, type LegalSlug } from "@/lib/legal/documents";
import { routeDecision } from "@/lib/brand-routes";
import { BitKorraLanding } from "@/components/landing/bitkorra-landing";

// Phase DOCS: the Privacy Policy, Terms of Service and Risk notice.

const BANNED = ["elevate", "unleash", "seamless", "revolutionize", "supercharge", "empower", "game-changer", "cutting-edge"];
const SLUGS: LegalSlug[] = ["privacy", "terms", "risk"];

describe("the legal documents", () => {
  it("each page says it's a draft pending legal review, at the top, and gives the contact", () => {
    for (const slug of SLUGS) {
      const { unmount, container } = render(<LegalPage doc={LEGAL_DOCUMENTS[slug]} />);
      const first = container.querySelector("main")!.firstElementChild!;
      expect(first).toHaveTextContent("Draft, pending legal review");
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(LEGAL_DOCUMENTS[slug].title);
      expect(screen.getByRole("link", { name: LEGAL_CONTACT })).toHaveAttribute("href", `mailto:${LEGAL_CONTACT}`);
      // Every section is in the contents list.
      const contents = screen.getByRole("navigation", { name: "Contents" });
      expect(within(contents).getAllByRole("link")).toHaveLength(LEGAL_DOCUMENTS[slug].sections.length);
      unmount();
    }
  });

  it("cover what was asked for", () => {
    const privacy = documentText(LEGAL_DOCUMENTS.privacy);
    for (const word of ["Nigeria Data Protection Act 2023", "email", "wallet addresses", "Error logs", "MongoDB Atlas", "Vercel", "Supabase", "Cloudinary", "Pinata", "Resend", "Sentry", "Alchemy", "How long we keep it", "Your rights", "72 hours"]) {
      expect(privacy, word).toContain(word);
    }
    const terms = documentText(LEGAL_DOCUMENTS.terms);
    for (const word of ["non-custodial", "You own your recovery phrase", "can't be reversed", "Test networks only", "What you can't do", "P2P trading and disputes", "Limits of our liability", "Federal Republic of Nigeria"]) {
      expect(terms, word).toContain(word);
    }
    const risk = documentText(LEGAL_DOCUMENTS.risk);
    for (const word of ["Not financial advice", "Crypto risks", "Smart contract risk", "A lost phrase means lost funds"]) expect(risk, word).toContain(word);
  });

  it("name the operator: the registered company, its RC number and registered address", () => {
    const details = "Avidevstudios Limited, a private company registered in Nigeria (RC 10069440), with its registered address at 5 Ogadie Street, Benin City, Edo State, Nigeria";
    expect(documentText(LEGAL_DOCUMENTS.privacy)).toContain(`run by ${details}.`);
    expect(documentText(LEGAL_DOCUMENTS.privacy)).toContain("Avidevstudios Limited is the data controller for both.");
    expect(documentText(LEGAL_DOCUMENTS.terms)).toContain(`These terms are between you and ${details}, which runs Beryl and BitKorra.`);
    render(<LegalPage doc={LEGAL_DOCUMENTS.terms} />);
    expect(screen.getByText(/These terms are between you and Avidevstudios Limited, a private company registered in Nigeria \(RC 10069440\)/)).toBeInTheDocument();
  });

  it("follow the copy rules: no em dashes, none of the banned words", () => {
    for (const slug of SLUGS) {
      const text = documentText(LEGAL_DOCUMENTS[slug]);
      expect(text).not.toContain("—");
      for (const word of BANNED) expect(text.toLowerCase(), `${slug}: ${word}`).not.toContain(word);
    }
    const readme = readFileSync(join(process.cwd(), "README.md"), "utf8");
    expect(readme).not.toContain("—");
    for (const word of BANNED) expect(readme.toLowerCase(), `README: ${word}`).not.toContain(word);
  });

  it("are public pages on both apps", () => {
    for (const path of ["/privacy", "/terms", "/risk"]) {
      expect(routeDecision("bitkorra", path)).toEqual({ action: "serve" });
      expect(routeDecision("beryl", path)).toEqual({ action: "serve" });
    }
  });
});

describe("links to them", () => {
  it("the footer links all three", () => {
    render(<LegalLinks />);
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
    expect(screen.getByRole("link", { name: "Terms of Service" })).toHaveAttribute("href", "/terms");
    expect(screen.getByRole("link", { name: "Risk notice" })).toHaveAttribute("href", "/risk");
  });

  it("the consent line names what you agree to", () => {
    render(<ConsentLine action="making an account" />);
    expect(screen.getByText(/By making an account you agree to the/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Terms of Service" })).toHaveAttribute("href", "/terms");
  });

  it("BitKorra's landing page links them in the footer and asks for consent next to the demo", () => {
    render(<BitKorraLanding contractsRepoUrl={null} />);
    expect(screen.getByRole("navigation", { name: "Legal" })).toBeInTheDocument();
    expect(screen.getByText(/By opening a demo or making an account you agree to the/)).toBeInTheDocument();
    expect(within(screen.getByRole("contentinfo")).getByText("© 2026 Avidevstudios Limited. RC 10069440.")).toBeInTheDocument();
  });
});
