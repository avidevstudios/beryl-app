import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Devices",
  description: "Where you're signed in.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
