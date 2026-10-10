import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Blocked users",
  description: "People you've blocked.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
