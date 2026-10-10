import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  // A template too, so Followers / Following below keep the " | Beryl" suffix.
  title: { default: "Profile", template: "%s | Beryl" },
  description: "A person's profile.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
