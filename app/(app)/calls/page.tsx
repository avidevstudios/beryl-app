import type { Metadata } from "next";
import { CallHistory } from "@/components/calls/call-history";

export const metadata: Metadata = {
  title: "Calls",
  description: "Your voice and video call history.",
};

export default function CallsPage() {
  return <CallHistory />;
}
