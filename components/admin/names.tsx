"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/input";
import { Mono, PageHeader, Person, QueryState, Section, Table, Td, When } from "@/components/admin/parts";
import { useAdminQuery } from "@/hooks/admin/use-admin";
import { qs } from "@/lib/admin/api";
import { fullName } from "@/lib/beryva/names/rules";
import type { AdminNamesView } from "@/server/admin/names.service";

/** Phase W-1: Beryl names (name.beryl) on Solana devnet, read only: only a name's owner can change it. */
export function AdminNames() {
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const q = useAdminQuery<AdminNamesView>(`/api/admin/names${qs({ q: search })}`);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSearch(text.trim());
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Names"
        description={
          <>
            Read only. Names are accounts of the Beryl Names program on Solana devnet, and only their owners can change them.{" "}
            {q.data && (
              <a href={q.data.programUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-accent-text hover:underline">
                Program on Solana Explorer<span className="sr-only"> (opens in a new tab)</span>
              </a>
            )}
          </>
        }
      />
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3" role="search">
        <SearchField label="Search names" placeholder="Name or owner address" value={text} onChange={(e) => setText(e.target.value)} className="min-w-[240px]" />
        <Button type="submit" variant="secondary">
          Search
        </Button>
      </form>
      <QueryState isLoading={q.isLoading} error={q.error} empty={(q.data?.items.length ?? 0) === 0} emptyTitle="No names" emptyText="No one has claimed a name that matches.">
        <Table label="Names" head={["Name", "Owner", "Records", "Registered"]}>
          {q.data?.items.map((n) => (
            <tr key={n.name}>
              <Td>
                <a href={n.explorerUrl} target="_blank" rel="noopener noreferrer" className="font-medium hover:underline">
                  {fullName(n.name)}<span className="sr-only"> (opens Solana Explorer in a new tab)</span>
                </a>
              </Td>
              <Td>
                {n.person ? <Person person={n.person} /> : <span className="text-xs text-text-muted">Not a BitKorra wallet</span>}
                <Mono className="block text-xs">{n.owner}</Mono>
              </Td>
              <Td className="max-w-[320px] text-xs">
                {n.records.evm && <span className="block break-all">ETH {n.records.evm}</span>}
                {n.records.sol && <span className="block break-all">SOL {n.records.sol}</span>}
                {n.records.btc && <span className="block break-all">BTC {n.records.btc}</span>}
                {n.records.avatar && <span className="block break-all">Avatar {n.records.avatar}</span>}
                {!n.records.evm && !n.records.sol && !n.records.btc && !n.records.avatar && <span className="text-text-muted">None</span>}
              </Td>
              <Td>
                <When at={n.registeredAt} />
              </Td>
            </tr>
          ))}
        </Table>
      </QueryState>
      {q.data && (
        <Section title="Reserved names">
          <p className="text-sm text-text-muted">
            Only the program&apos;s authority can register these.{" "}
            {q.data.authority ? (
              <>
                Authority: <Mono>{q.data.authority}</Mono>
              </>
            ) : (
              "The program isn't set up yet, so no one can."
            )}
          </p>
          <p className="mt-2 text-sm">{q.data.reserved.join(", ")}</p>
        </Section>
      )}
    </div>
  );
}
