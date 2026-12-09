import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { initialsFor } from "@/lib/initials";
import { Avatar } from "@/components/ui/avatar";

describe("initialsFor", () => {
  it("leaves out anything in brackets", () => {
    expect(initialsFor("Nneka (demo)")).toBe("N");
    expect(initialsFor("Kemi Okafor [admin]")).toBe("KO");
  });

  it("uses letters only: no symbols, digits or emoji", () => {
    expect(initialsFor("Kemi Okafor")).toBe("KO");
    expect(initialsFor("@ada.demo 2")).toBe("A");
    expect(initialsFor("Tolu 🎵 Adeyemi!")).toBe("TA");
    expect(initialsFor("ébò ọlá")).toBe("ÉỌ");
    for (const name of ["Nneka (demo)", "x_y-z", "(1) Bisi", "Dayo-Bello", "#$%Chidi"]) {
      expect(initialsFor(name)).toMatch(/^\p{L}{1,2}$/u);
    }
  });

  it("gives ? when the name has no letters", () => {
    expect(initialsFor("")).toBe("?");
    expect(initialsFor("(demo) 123 !!")).toBe("?");
  });

  it("the avatar shows the letters-only initials", () => {
    const { container } = render(<Avatar src={null} name="Nneka (demo)" />);
    expect(container.textContent).toBe("N");
  });
});
