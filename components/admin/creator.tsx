"use client";

import { useState } from "react";
import { Mono, PageHeader, Person, QueryState, Section, Table, Td, When } from "@/components/admin/parts";
import { useAdminQuery } from "@/hooks/admin/use-admin";
import { qs } from "@/lib/admin/api";
import type { AdminCreatorView } from "@/server/admin/creator.service";

/** Phase W-2: tips, paid-post purchases and paid posts, read only. New ones can be paused with the "Tips and paid posts" kill switch. */
const STATUSES = ["", "confirmed", "pending", "draft", "failed", "cancelled"];

export function AdminCreator() {
  const [status, setStatus] = useState("");
  const q = useAdminQuery<AdminCreatorView>(`/api/admin/creator${qs({ status })}`);
  const d = q.data;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Tips and paid posts"
        description="Read only. Money moves wallet to wallet on chain, so nothing here can be reversed. Pause new tips and purchases with the kill switch."
      />
      {d && (
        <ul className="flex flex-wrap gap-4 text-sm">
          {d.contracts.map((c) => (
            <li key={c.url}>
              <a href={c.url} target="_blank" rel="noopener noreferrer" className="font-medium text-accent-text hover:underline">
                {c.label}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      <Section
        title="Tips and purchases"
        actions={
          <label className="flex items-center gap-2 text-sm text-text">
            Status
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="h-9 rounded border-hairline border-border-control bg-surface px-2">
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s || "All"}
                </option>
              ))}
            </select>
          </label>
        }
      >
        <QueryState isLoading={q.isLoading} error={q.error} empty={(d?.payments.length ?? 0) === 0} emptyTitle="None yet" emptyText="No tips or purchases match.">
          <Table label="Tips and purchases" head={["What", "From", "To", "Amount", "Status", "When"]}>
            {d?.payments.map((p) => (
              <tr key={p.paymentId}>
                <Td>
                  {p.kind === "tip" ? "Tip" : "Purchase"}
                  <span className="block text-xs text-text-muted">
                    {p.chain}, {p.method === "beryva" ? "BitKorra wallet" : "own wallet"}
                  </span>
                  {p.note && <span className="block text-xs text-text-muted">&ldquo;{p.note}&rdquo;</span>}
                </Td>
                <Td>
                  <Person person={p.payer} />
                </Td>
                <Td>
                  <Person person={p.creator} />
                </Td>
                <Td>
                  <Mono>{p.amount}</Mono>
                </Td>
                <Td>
                  {p.status}
                  {p.failureReason && <span className="block text-xs text-text-muted">{p.failureReason}</span>}
                  {p.explorerUrl && (
                    <a href={p.explorerUrl} target="_blank" rel="noopener noreferrer" className="block text-xs text-accent-text hover:underline">
                      Explorer<span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  )}
                </Td>
                <Td>
                  <When at={p.createdAt} />
                </Td>
              </tr>
            ))}
          </Table>
        </QueryState>
      </Section>
      <Section title="Paid posts">
        <QueryState isLoading={q.isLoading} error={q.error} empty={(d?.paidPosts.length ?? 0) === 0} emptyTitle="None yet" emptyText="No one has made a paid post.">
          <Table label="Paid posts" head={["Creator", "Post", "Price", "Status", "Sales", "Made"]}>
            {d?.paidPosts.map((p) => (
              <tr key={p.paidPostId}>
                <Td>
                  <Person person={p.creator} />
                </Td>
                <Td>
                  {p.postType === "channel_post" ? "Channels" : "Community"} <Mono className="block">{p.postId}</Mono>
                  <span className="block text-xs text-text-muted">{p.files} encrypted files on IPFS</span>
                </Td>
                <Td>
                  <Mono>{p.price}</Mono>
                  <span className="block text-xs text-text-muted">{p.chain}</span>
                </Td>
                <Td>{p.status === "active" ? (p.open ? "On sale" : "Sales closed") : p.status}</Td>
                <Td>{p.sales}</Td>
                <Td>
                  <When at={p.createdAt} />
                </Td>
              </tr>
            ))}
          </Table>
        </QueryState>
      </Section>
      {d && (
        <p className="text-xs text-text-muted">
          Event index:{" "}
          {d.index.length === 0 ? "not run yet" : d.index.map((i) => `${i.chain} ${i.lastRunAt ? new Date(i.lastRunAt).toLocaleString() : "never"}${i.lastError ? " (last run failed)" : ""}`).join(" · ")}
        </p>
      )}
    </div>
  );
}
