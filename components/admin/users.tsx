"use client";

import { useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/input";
import { PageHeader, QueryState, StatusWord, Table, Td, When } from "@/components/admin/parts";
import { useAdminQuery } from "@/hooks/admin/use-admin";
import type { UserSearchRow } from "@/server/admin/users.service";
import Link from "next/link";

/** Phase A-1: find a person by username, email, phone number or wallet address. */
export function AdminUsers() {
  const router = useRouter();
  const params = useSearchParams();
  const q = params.get("q") ?? "";
  const [text, setText] = useState(q);
  const results = useAdminQuery<{ items: UserSearchRow[] }>(q.trim().length >= 2 ? `/api/admin/users?q=${encodeURIComponent(q)}` : null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    router.replace(`/admin/users?q=${encodeURIComponent(text.trim())}`);
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="People" description="Search by username, email, phone number (with the country code) or a wallet address. Every search is in the audit log." />
      <form onSubmit={submit} className="flex max-w-xl gap-2" role="search">
        <SearchField label="Search people" placeholder="@username, email, +234…, 0x…" value={text} onChange={(e) => setText(e.target.value)} className="flex-1" />
        <Button type="submit">Search</Button>
      </form>
      {q.trim().length >= 2 && (
        <QueryState isLoading={results.isLoading} error={results.error} empty={(results.data?.items.length ?? 0) === 0} emptyTitle="No one matches" emptyText="Check the spelling, or search by another detail.">
          <Table label="People found" head={["Person", "Email", "Matched by", "Joined", "Status"]}>
            {results.data?.items.map((u) => (
              <tr key={u.userId}>
                <Td>
                  <Link href={`/admin/users/${u.userId}`} className="text-accent-text hover:underline">
                    {u.name} <span className="text-text-muted">@{u.username}</span>
                  </Link>
                </Td>
                <Td>{u.email ?? <span className="text-text-muted">Wallet only</span>}</Td>
                <Td>{u.matchedBy}</Td>
                <Td>
                  <When at={u.createdAt} />
                </Td>
                <Td className="flex flex-wrap gap-1">
                  {u.restriction ? <StatusWord status={u.restriction} /> : <StatusWord status="ok" label="Active" />}
                  {u.frozen && <StatusWord status="paused" label="Money frozen" />}
                </Td>
              </tr>
            ))}
          </Table>
        </QueryState>
      )}
    </div>
  );
}
