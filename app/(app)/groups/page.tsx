import Link from "next/link";
import { Plus } from "lucide-react";
import { GroupList } from "@/components/group/group-list";

export default function GroupsPage() {
  return (
    <div className="mx-auto max-w-lg">
      <div className="flex items-center justify-between px-4 pt-4">
        <h1 className="text-lg font-semibold text-text">Groups</h1>
        <Link href="/groups/new" className="rounded p-2 hover:bg-surface-elevated" aria-label="New group">
          <Plus className="h-5 w-5 text-primary" />
        </Link>
      </div>
      <GroupList />
    </div>
  );
}
