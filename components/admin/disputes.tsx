"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, inputClassName } from "@/components/ui/input";
import { Tabs } from "@/components/ui/tabs";
import { Notice } from "@/components/ui/notice";
import { PageHeader, Person, QueryState, ReasonDialog, Section, StatusWord, Table, Td, When, Mono } from "@/components/admin/parts";
import { useAdminAction, useAdminMe, useAdminQuery } from "@/hooks/admin/use-admin";
import { adminApi, errorText } from "@/lib/admin/api";
import { useQueryClient } from "@tanstack/react-query";
import type { CaseOrderView, DisputeRow, DisputeView } from "@/server/admin/disputes.service";
import type { PersonRef } from "@/server/admin/views";
import { can, DISPUTE_STATE_LABELS, type DisputeState } from "@/lib/admin/config";
import { cn } from "@/lib/utils";

/**
 * Phase A-1: the disputes framework. Cases, states, evidence, internal
 * notes and the timeline. Phase I-8: a P2P case shows its order (chat and
 * escrow), and resolving it settles the escrow on chain with the arbiter
 * key; a large one asks a second admin first (four-eyes).
 */
export function AdminDisputes() {
  const [state, setState] = useState<"open" | "closed" | "mine">("open");
  const [opening, setOpening] = useState(false);
  const me = useAdminMe();
  const q = useAdminQuery<{ items: DisputeRow[] }>(`/api/admin/disputes?${state === "mine" ? "state=open&mine=1" : `state=${state}`}`);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Disputes"
        description="The framework for P2P disputes (I-8). There's no P2P trading yet, so cases are opened by hand."
        actions={can(me.data?.role, "disputes.manage") && <Button onClick={() => setOpening((v) => !v)}>{opening ? "Close the form" : "Open a case"}</Button>}
      />
      {opening && <OpenCase onDone={() => setOpening(false)} />}
      <Tabs label="Cases" value={state} onChange={setState} items={[{ value: "open", label: "Open" }, { value: "mine", label: "Assigned to me" }, { value: "closed", label: "Closed" }]} />
      <QueryState isLoading={q.isLoading} error={q.error} empty={(q.data?.items.length ?? 0) === 0} emptyTitle="No cases">
        <Table label="Cases" head={["Case", "Buyer", "Seller", "Amount", "State", "With", "Updated"]}>
          {q.data?.items.map((d) => (
            <tr key={d.disputeId}>
              <Td>
                <Link href={`/admin/disputes/${d.disputeId}`} className="text-accent-text hover:underline">
                  {d.ref}
                </Link>
                <span className="block text-xs text-text-muted">{d.subject}</span>
              </Td>
              <Td>
                <Person person={d.buyer} />
              </Td>
              <Td>
                <Person person={d.seller} />
              </Td>
              <Td>{d.amount ?? ""}</Td>
              <Td>
                <StatusWord status={d.state} label={DISPUTE_STATE_LABELS[d.state]} />
              </Td>
              <Td>{d.assignedTo ? d.assignedTo.name : <span className="text-text-muted">No one</span>}</Td>
              <Td>
                <When at={d.updatedAt} />
              </Td>
            </tr>
          ))}
        </Table>
      </QueryState>
    </div>
  );
}

function OpenCase({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ subject: "", buyer: "", seller: "", amount: "", asset: "NGN", orderRef: "", reason: "" });
  const [error, setError] = useState<string | null>(null);
  const open = useAdminAction<typeof f, { disputeId: string }>("/api/admin/disputes");
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    open.mutate(f, { onSuccess: onDone, onError: (err) => setError(errorText(err)) });
  };
  return (
    <Card>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2" noValidate>
        <Field label="Subject" className="sm:col-span-2">
          {(p) => <Input {...p} value={f.subject} onChange={set("subject")} maxLength={140} />}
        </Field>
        <Field label="Buyer's username">{(p) => <Input {...p} value={f.buyer} onChange={set("buyer")} placeholder="@username" />}</Field>
        <Field label="Seller's username">{(p) => <Input {...p} value={f.seller} onChange={set("seller")} placeholder="@username" />}</Field>
        <Field label="Amount (optional)">{(p) => <Input {...p} inputMode="decimal" value={f.amount} onChange={set("amount")} />}</Field>
        <Field label="Asset">{(p) => <Input {...p} value={f.asset} onChange={set("asset")} maxLength={6} />}</Field>
        <Field label="Order reference (optional)" hint="I-8 fills this in from the P2P order.">
          {(p) => <Input {...p} value={f.orderRef} onChange={set("orderRef")} maxLength={80} />}
        </Field>
        <Field label="Why you're opening it" hint="Internal. Goes in the timeline and the audit log." className="sm:col-span-2" error={error ?? undefined}>
          {(p) => <textarea {...p} className={cn(inputClassName, "h-20 py-2")} value={f.reason} onChange={set("reason")} maxLength={500} />}
        </Field>
        <Button type="submit" className="self-start" loading={open.isPending} loadingText="Opening…">
          Open case
        </Button>
      </form>
    </Card>
  );
}

export function AdminDisputePage({ disputeId }: { disputeId: string }) {
  const me = useAdminMe();
  const role = me.data?.role;
  const q = useAdminQuery<{ dispute: DisputeView }>(`/api/admin/disputes/${disputeId}`);
  const admins = useAdminQuery<{ items: (PersonRef & { role: string })[] }>(can(role, "disputes.manage") ? "/api/admin/admins" : null);
  const move = useAdminAction<{ state: DisputeState; reason: string }>(`/api/admin/disputes/${disputeId}/state`);
  const assign = useAdminAction<{ adminUserId: string; reason: string }>(`/api/admin/disputes/${disputeId}/assign`);
  const order = useAdminQuery<{ order: CaseOrderView | null }>(`/api/admin/disputes/${disputeId}/order`);
  const askFourEyes = useAdminAction<{ toBuyer: boolean; reason: string }>(`/api/admin/disputes/${disputeId}/resolve-request`);
  const [asking, setAsking] = useState<boolean | null>(null);
  const p2p = order.data?.order ?? null;
  const [moving, setMoving] = useState<DisputeState | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [assignee, setAssignee] = useState("");
  const d = q.data?.dispute;
  const resolve = (s: DisputeState) => s === "resolved_buyer" || s === "resolved_seller";

  return (
    <div className="flex flex-col gap-6">
      <Link href="/admin/disputes" className="inline-flex min-h-tap items-center gap-1 self-start text-sm font-semibold text-accent-text hover:text-accent-hover">
        <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Disputes
      </Link>
      <QueryState isLoading={q.isLoading} error={q.error}>
        {d && (
          <>
            <PageHeader
              title={`${d.ref}: ${d.subject}`}
              description={
                <>
                  Opened <When at={d.createdAt} />
                  {d.orderRef && <> · order {d.orderRef}</>}
                </>
              }
            />
            <Card className="grid gap-3 text-sm sm:grid-cols-4">
              <div>
                <p className="text-xs text-text-muted">State</p>
                <StatusWord status={d.state} label={DISPUTE_STATE_LABELS[d.state]} />
              </div>
              <div>
                <p className="text-xs text-text-muted">Buyer</p>
                <Person person={d.buyer} />
              </div>
              <div>
                <p className="text-xs text-text-muted">Seller</p>
                <Person person={d.seller} />
              </div>
              <div>
                <p className="text-xs text-text-muted">Amount</p>
                <p className="text-text">{d.amount ?? "Not set"}</p>
              </div>
            </Card>
            {d.moves.length > 0 && can(role, "disputes.manage") && (
              <Section title="Move the case">
                <div className="flex flex-wrap gap-2">
                  {d.moves
                    .filter((s) => !resolve(s) || (can(role, "disputes.resolve") && !p2p?.fourEyes))
                    .map((s) => (
                      <Button key={s} size="sm" variant={s === "cancelled" ? "destructive" : "secondary"} onClick={() => setMoving(s)}>
                        {DISPUTE_STATE_LABELS[s]}
                      </Button>
                    ))}
                  <Button size="sm" variant="ghost" onClick={() => setAssigning(true)}>
                    {d.assignedTo ? `With ${d.assignedTo.name}. Reassign` : "Assign"}
                  </Button>
                </div>
                {p2p?.fourEyes && d.moves.some(resolve) && can(role, "disputes.resolve") && (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setAsking(true)}>
                      Request four-eyes: buyer
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setAsking(false)}>
                      Request four-eyes: seller
                    </Button>
                  </div>
                )}
                {d.moves.some(resolve) &&
                  (p2p ? (
                    <Notice title="Resolving moves the crypto">
                      Resolving for the buyer releases the escrow to the buyer; for the seller it returns it to the seller. The arbiter key signs it on chain and it can&apos;t be undone.
                      {p2p.fourEyes && " This order is large, so a second admin must approve the resolution."}
                    </Notice>
                  ) : (
                    <Notice title="No money moves">This case isn&apos;t about a P2P order, so resolving records the decision only.</Notice>
                  ))}
              </Section>
            )}
            {p2p && <CaseOrder o={p2p} />}
            <Evidence d={d} canAdd={can(role, "disputes.manage") && d.moves.length > 0} />
            <Timeline d={d} canNote={can(role, "disputes.manage") && d.moves.length > 0} />
          </>
        )}
      </QueryState>
      {moving && (
        <ReasonDialog
          title={`Move to "${DISPUTE_STATE_LABELS[moving]}"?`}
          description={resolve(moving) || moving === "cancelled" ? "This closes the case. It can't be reopened." : "The timeline records who moved it and why."}
          confirmLabel={DISPUTE_STATE_LABELS[moving]}
          destructive={moving === "cancelled"}
          onClose={() => setMoving(null)}
          onConfirm={(reason) => move.mutateAsync({ state: moving, reason })}
        />
      )}
      {asking !== null && (
        <ReasonDialog
          title={`Ask a second admin to resolve for the ${asking ? "buyer" : "seller"}?`}
          description="Another admin with permission to resolve must approve it. Then the arbiter key settles the escrow on chain."
          confirmLabel="Request approval"
          onClose={() => setAsking(null)}
          onConfirm={(reason) => askFourEyes.mutateAsync({ toBuyer: asking, reason })}
        />
      )}
      {assigning && (
        <ReasonDialog
          title="Assign this case"
          confirmLabel="Assign"
          canConfirm={Boolean(assignee)}
          extra={
            <Field label="To">
              {(p) => (
                <select {...p} className={inputClassName} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                  <option value="">Pick an admin</option>
                  {admins.data?.items
                    .filter((a) => a.role !== "moderator")
                    .map((a) => (
                      <option key={a.userId} value={a.userId}>
                        {a.name} (@{a.username}, {a.role})
                      </option>
                    ))}
                </select>
              )}
            </Field>
          }
          onClose={() => setAssigning(false)}
          onConfirm={(reason) => assign.mutateAsync({ adminUserId: assignee, reason })}
        />
      )}
    </div>
  );
}

function Evidence({ d, canAdd }: { d: DisputeView; canAdd: boolean }) {
  const qc = useQueryClient();
  const file = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<"buyer" | "seller" | "beryl">("buyer");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const upload = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const f = file.current?.files?.[0];
    if (!f) return setError("Pick a file first.");
    if (f.size > 2 * 1024 * 1024) return setError("Files can be up to 2 MB.");
    const form = new FormData();
    form.set("file", f);
    form.set("source", source);
    setBusy(true);
    try {
      await adminApi.upload(`/api/admin/disputes/${d.disputeId}/evidence`, form);
      if (file.current) file.current.value = "";
      await qc.invalidateQueries({ queryKey: ["admin"] });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title={`Evidence (${d.evidence.length})`}>
      {d.evidence.length > 0 && (
        <Table label="Evidence" head={["File", "From", "Added", "Fingerprint"]}>
          {d.evidence.map((e) => (
            <tr key={e.evidenceId}>
              <Td>
                <a href={`/api/admin/disputes/${d.disputeId}/evidence/${e.evidenceId}`} className="text-accent-text hover:underline">
                  {e.fileName}
                </a>
                <span className="block text-xs text-text-muted">
                  {e.contentType}, {Math.ceil(e.size / 1024)} KB
                </span>
              </Td>
              <Td>{e.source}</Td>
              <Td>
                {e.uploadedBy?.name ?? "Admin"}, <When at={e.createdAt} />
              </Td>
              <Td>
                <Mono>{e.sha256.slice(0, 16)}…</Mono>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {canAdd && (
        <form onSubmit={upload} className="flex flex-wrap items-end gap-3">
          <Field label="File" hint="PNG, JPEG, WebP or PDF, up to 2 MB. Admins only; it opens as a download.">
            {(p) => <input {...p} ref={file} type="file" accept="image/png,image/jpeg,image/webp,application/pdf" className={inputClassName} />}
          </Field>
          <Field label="From">
            {(p) => (
              <select {...p} className={inputClassName} value={source} onChange={(e) => setSource(e.target.value as typeof source)}>
                <option value="buyer">Buyer</option>
                <option value="seller">Seller</option>
                <option value="beryl">BitKorra</option>
              </select>
            )}
          </Field>
          <Button type="submit" variant="secondary" loading={busy} loadingText="Uploading…">
            Add evidence
          </Button>
          {error && (
            <p role="alert" className="w-full text-sm text-danger">
              {error}
            </p>
          )}
        </form>
      )}
    </Section>
  );
}

function Timeline({ d, canNote }: { d: DisputeView; canNote: boolean }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const note = useAdminAction<{ text: string }>(`/api/admin/disputes/${d.disputeId}/notes`);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (text.trim().length < 2) return setError("Write a note first.");
    note.mutate({ text: text.trim() }, { onSuccess: () => setText(""), onError: (err) => setError(errorText(err)) });
  };
  const LABEL: Record<string, string> = { opened: "Opened", state: "Moved", note: "Note", evidence: "Evidence", assigned: "Assigned" };
  return (
    <Section title="Timeline">
      <p className="text-sm text-text-muted">Internal. The buyer and seller never see notes.</p>
      {canNote && (
        <form onSubmit={submit} className="flex flex-col gap-2">
          <Field label="Add a note" error={error ?? undefined}>
            {(p) => <textarea {...p} className={cn(inputClassName, "h-20 py-2")} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />}
          </Field>
          <Button type="submit" size="sm" variant="secondary" className="self-start" loading={note.isPending} loadingText="Saving…">
            Add note
          </Button>
        </form>
      )}
      <ol className="flex flex-col gap-2">
        {[...d.timeline].reverse().map((t, i) => (
          <li key={i}>
            <Card padding="sm" className="flex flex-col gap-1 text-sm">
              <p className="text-xs text-text-muted">
                {LABEL[t.kind] ?? t.kind}
                {t.state ? `: ${DISPUTE_STATE_LABELS[t.state]}` : ""} · {t.by?.name ?? "Admin"}, <When at={t.at} />
              </p>
              {t.text && <p className="whitespace-pre-wrap text-text">{t.text}</p>}
            </Card>
          </li>
        ))}
      </ol>
    </Section>
  );
}

/** Phase I-8: the order behind a P2P case: what was agreed, the escrow now, the transactions and the chat. */
function CaseOrder({ o }: { o: CaseOrderView }) {
  return (
    <Section title={`Order ${o.ref}`}>
      <Card className="grid gap-3 text-sm sm:grid-cols-3">
        <div>
          <p className="text-xs text-text-muted">Order</p>
          <p className="text-text">
            {o.amountText} for {o.nairaText}
          </p>
          <p className="text-text-muted">
            {o.chain === "solana" ? "Solana devnet" : "Ethereum Sepolia"}, {o.method === "bank" ? "bank transfer" : "BitKorra naira balance"}
          </p>
        </div>
        <div>
          <p className="text-xs text-text-muted">Status here</p>
          <p className="text-text">{o.status}</p>
          {o.method === "naira_balance" && <p className="text-text-muted">{o.nairaPaid ? "Naira paid through the ledger" : "No naira payment in the ledger"}</p>}
        </div>
        <div>
          <p className="text-xs text-text-muted">Escrow on chain now</p>
          {o.onChain ? (
            <p className="text-text">
              {o.onChain.state}, fee {o.onChain.feeBps / 100}%
            </p>
          ) : (
            <p className="text-text-muted">Couldn&apos;t read the network.</p>
          )}
        </div>
        <div className="sm:col-span-3">
          <p className="text-xs text-text-muted">Buyer&apos;s wallet</p>
          <Mono>{o.buyerAddress}</Mono>
          <p className="mt-2 text-xs text-text-muted">Seller&apos;s wallet</p>
          <Mono>{o.sellerAddress}</Mono>
          {o.bank && (
            <p className="mt-2 text-text-muted">
              Seller&apos;s bank: {o.bank.bankName}, {o.bank.accountNumber}, {o.bank.accountName}
            </p>
          )}
        </div>
      </Card>
      {o.txs.length > 0 && (
        <Table head={["Step", "Transaction", "When"]} label="Order transactions">
          {o.txs.map((t) => (
            <tr key={t.hash + t.step}>
              <Td>{t.step}</Td>
              <Td>
                <a href={t.url} target="_blank" rel="noreferrer" className="text-accent-text hover:underline">
                  <Mono>{`${t.hash.slice(0, 10)}...${t.hash.slice(-6)}`}</Mono>
                </a>
              </Td>
              <Td>
                <When at={t.at} />
              </Td>
            </tr>
          ))}
        </Table>
      )}
      <Card className="flex max-h-96 flex-col gap-2 overflow-y-auto text-sm">
        <p className="text-xs text-text-muted">Order chat (read only)</p>
        {o.chat.length === 0 && <p className="text-text-muted">No messages.</p>}
        {o.chat.map((m) => (
          <p key={m.id} className={cn(m.from === "system" && "text-text-muted")}>
            <span className="font-medium">{m.from === "system" ? "BitKorra" : m.from === "buyer" ? "Buyer" : "Seller"}:</span> {m.text}{" "}
            <span className="text-xs text-text-muted">
              <When at={m.at} />
            </span>
          </p>
        ))}
      </Card>
    </Section>
  );
}
