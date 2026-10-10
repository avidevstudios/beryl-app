import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Notification settings",
  description: "What you're notified about.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
