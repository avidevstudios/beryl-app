import type { Metadata } from "next";
import { CreateGroupForm } from "@/components/group/create-group-form";

export const metadata: Metadata = {
  title: "New group",
  description: "Create a group chat.",
};

export default function NewGroupPage() {
  return <CreateGroupForm />;
}
