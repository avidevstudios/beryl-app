import type { Metadata } from "next";
import { StatusList } from "@/components/status/status-list";

export const metadata: Metadata = {
  title: "Status",
  description: "Status updates from you and your friends.",
};

export default function StatusPage() {
  return <StatusList />;
}
