import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Privacy settings",
  description: "Who can message you, call you, see you online, see your status and find you.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
