"use client";

import { useState, type FormEvent } from "react";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, inputClassName } from "@/components/ui/input";
import { Mono, PageHeader, Person, QueryState, ReasonDialog, Section, StatusWord, Table, Td, When } from "@/components/admin/parts";
import { useAdminAction, useAdminMe, useAdminQuery } from "@/hooks/admin/use-admin";
import { errorText } from "@/lib/admin/api";
import type { AdminUserView } from "@/server/admin/users.service";
import { can, SUSPENSION_DAYS } from "@/lib/admin/config";
import { cn } from "@/lib/utils";

/**
 * Phase A-1: one person. Profile, status, sessions, reports against them,
 * admin notes, and (for money roles) KYC, naira, wallets (addresses only),
 * sends and swaps. Each action asks for a reason; unfreezing and raising
 * limits only ask, and wait for a second admin.
 */
type Action =
  | { kind: "logout"; sessionId?: string; label: string }
  | { kind: "warn" }
  | { kind: "suspend" }
  | { kind: "ban" }
  | { kind: "unban" }
  | { kind: "freeze" }
  | { kind: "unfreeze" }
  | { kind: "limits" }
  | { kind: "adjust" };

export function AdminUserPage({ userId }: { userId: string }) {
  const me = useAdminMe();
  const role = me.data?.role;
  const q = useAdminQuery<{ user: AdminUserView }>(`/api/admin/users/${userId}`);
  const [action, setAction] = useState<Action | null>(null);
  const u = q.data?.user;
  const base = `/api/admin/users/${userId}`;
  const logout = useAdminAction<{ sessionId?: string; reason: string }>(`${base}/logout`);
  const restrict = useAdminAction<{ action: string; days?: number; reason: string }>(`${base}/restrict`);
  const freeze = useAdminAction<{ reason: string }>(`${base}/freeze`);
  const unfreeze = useAdminAction<{ reason: string }>(`${base}/unfreeze`);
  const limits = useAdminAction<Record<string, unknown>>(`${base}/limits`);
  const adjust = useAdminAction<Record<string, unknown>>("/api/admin/money/adjustments");

  return (
    <div className="flex flex-col gap-6">
      <Link href="/admin/users" className="inline-flex min-h-tap items-center gap-1 self-start text-sm font-semibold text-accent-text hover:text-accent-hover">
        <ChevronLeft className="h-4 w-4" aria-hidden="true" /> People
      </Link>
      <QueryState isLoading={q.isLoading} error={q.error}>
        {u && (
          <>
            <PageHeader
              title={u.profile.name}
              description={
                <>
                  @{u.profile.username} · joined <When at={u.profile.createdAt} />
                  {u.profile.adminRole && <> · admin ({u.profile.adminRole})</>}
                </>
              }
              actions={
                <>
                  {can(role, "users.restrict") && !u.profile.restriction && (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => setAction({ kind: "warn" })}>
                        Warn
                      </Button>
                      <Button size="sm" variant="destructive" onClick={() => setAction({ kind: "suspend" })}>
                        Suspend
                      </Button>
                      <Button size="sm" variant="destructive" onClick={() => setAction({ kind: "ban" })}>
                        Ban
                      </Button>
                    </>
                  )}
                  {can(role, "users.restrict") && u.profile.restriction && (
                    <Button size="sm" variant="secondary" onClick={() => setAction({ kind: "unban" })}>
                      {u.profile.restriction.kind === "banned" ? "Lift ban" : "Lift suspension"}
                    </Button>
                  )}
                  {can(role, "users.force_logout") && u.sessions.length > 0 && (
                    <Button size="sm" variant="secondary" onClick={() => setAction({ kind: "logout", label: "all devices" })}>
                      Log out everywhere
                    </Button>
                  )}
                </>
              }
            />
            <Section title="Profile">
              <Card className="grid gap-3 text-sm sm:grid-cols-2">
                <Row label="Email">{u.profile.email ?? "None (signs in with a wallet)"}</Row>
                <Row label="Sign-in wallets">
                  {u.profile.signInWallets.length === 0
                    ? "None"
                    : u.profile.signInWallets.map((w) => (
                        <span key={w.address} className="block break-all font-mono text-xs">
                          {w.chain === "ethereum" ? "ETH" : "SOL"} {w.address}
                        </span>
                      ))}
                </Row>
                <Row label="Phone">{u.profile.phone ? `${u.profile.phone}${u.profile.phoneVerified ? " (verified)" : " (not verified)"}` : "None"}</Row>
                <Row label="Status">
                  {u.profile.restriction ? (
                    <>
                      <StatusWord status={u.profile.restriction.kind} />
                      {u.profile.restriction.until && (
                        <span className="ml-2 text-text-muted">
                          until <When at={u.profile.restriction.until} />
                        </span>
                      )}
                    </>
                  ) : (
                    <StatusWord status="ok" label="Active" />
                  )}
                </Row>
                <Row label="Last seen">
                  <When at={u.profile.lastSeenAt} />
                </Row>
                <Row label="Channel">{u.profile.hasChannel ? "Yes" : "No"}</Row>
                {u.profile.bio && <Row label="Bio">{u.profile.bio}</Row>}
              </Card>
            </Section>

            {u.money && <Money u={u} role={role} onAction={setAction} />}

            <Section title={`Signed-in devices (${u.sessions.length})`}>
              {u.sessions.length === 0 ? (
                <p className="text-sm text-text-muted">Not signed in anywhere.</p>
              ) : (
                <Table label="Sessions" head={["Device", "Signed in", "Last active", ""]}>
                  {u.sessions.map((s) => (
                    <tr key={s.sessionId}>
                      <Td>{s.label}</Td>
                      <Td>
                        <When at={s.createdAt} />
                      </Td>
                      <Td>
                        <When at={s.lastActiveAt} />
                      </Td>
                      <Td>
                        {can(role, "users.force_logout") && (
                          <Button size="sm" variant="ghost" onClick={() => setAction({ kind: "logout", sessionId: s.sessionId, label: s.label })}>
                            Log out
                          </Button>
                        )}
                      </Td>
                    </tr>
                  ))}
                </Table>
              )}
            </Section>

            <Section title={`Reports about them (${u.reports.length})`}>
              {u.reports.length === 0 ? (
                <p className="text-sm text-text-muted">None.</p>
              ) : (
                <Table label="Reports" head={["What", "Reason", "Status", "When"]}>
                  {u.reports.map((r) => (
                    <tr key={r.reportId}>
                      <Td>
                        {r.targetType.replace("_", " ")}
                        {r.escalated ? " (sent on by community)" : ""}
                      </Td>
                      <Td>{r.reason}</Td>
                      <Td>
                        <StatusWord status={r.status} />
                      </Td>
                      <Td>
                        <When at={r.createdAt} />
                      </Td>
                    </tr>
                  ))}
                </Table>
              )}
            </Section>

            {can(role, "users.notes") && <Notes userId={userId} notes={u.notes} />}
          </>
        )}
      </QueryState>

      {action && u && (
        <UserActionDialog
          action={action}
          name={u.profile.name}
          onClose={() => setAction(null)}
          run={async (reason, extra) => {
            if (action.kind === "logout") return logout.mutateAsync({ sessionId: action.sessionId, reason });
            if (action.kind === "warn" || action.kind === "ban" || action.kind === "unban") return restrict.mutateAsync({ action: action.kind, reason });
            if (action.kind === "suspend") return restrict.mutateAsync({ action: "suspend", days: Number(extra.days), reason });
            if (action.kind === "freeze") return freeze.mutateAsync({ reason });
            if (action.kind === "unfreeze") return unfreeze.mutateAsync({ reason });
            if (action.kind === "limits") return limits.mutateAsync({ ...extra, reason });
            return adjust.mutateAsync({ userId, direction: extra.direction, amount: extra.amount, reason });
          }}
        />
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-text-muted">{label}</span>
      <span className="text-text">{children}</span>
    </div>
  );
}

function Money({ u, role, onAction }: { u: AdminUserView; role: AdminUserView["profile"]["adminRole"] | undefined | string; onAction: (a: Action) => void }) {
  const m = u.money!;
  const r = role as Parameters<typeof can>[0];
  return (
    <>
      <Section
        title="Money"
        actions={
          <div className="flex flex-wrap gap-2">
            {can(r, "users.freeze_money") && !m.frozen && (
              <Button size="sm" variant="destructive" onClick={() => onAction({ kind: "freeze" })}>
                Freeze money
              </Button>
            )}
            {can(r, "users.unfreeze_money") && m.frozen && (
              <Button size="sm" variant="secondary" onClick={() => onAction({ kind: "unfreeze" })}>
                Ask to unfreeze
              </Button>
            )}
            {can(r, "users.raise_limits") && m.kyc.tier >= 1 && (
              <Button size="sm" variant="secondary" onClick={() => onAction({ kind: "limits" })}>
                Ask to raise limits
              </Button>
            )}
            {can(r, "money.ledger_adjust") && (
              <Button size="sm" variant="secondary" onClick={() => onAction({ kind: "adjust" })}>
                Ask for a ledger adjustment
              </Button>
            )}
          </div>
        }
      >
        {m.frozen && (
          <Card className="border-warning text-sm text-text">
            Money frozen since <When at={m.frozen.at} /> by {m.frozen.by ? `${m.frozen.by.name}` : "an admin"}. {m.frozen.reason && <>&ldquo;{m.frozen.reason}&rdquo;</>}
          </Card>
        )}
        <Card className="grid gap-3 text-sm sm:grid-cols-3">
          <Row label="KYC tier">
            Tier {m.kyc.tier}
            {m.kyc.tier3Pending && " (Tier 3 waiting for review)"}
          </Row>
          <Row label="Identity">{m.kyc.tier2 ? `${m.kyc.tier2.method.toUpperCase()} ending ${m.kyc.tier2.last4}, ${m.kyc.tier2.legalName}` : "Not verified"}</Row>
          <Row label="Address">{m.kyc.tier3 ? `${m.kyc.tier3.city}, ${m.kyc.tier3.state}` : "Not verified"}</Row>
          <Row label="Naira balance">{m.naira.balance}</Row>
          <Row label="Naira account">{m.naira.account ? `${m.naira.account.bankName} ${m.naira.account.accountNumber} (${m.naira.account.provider})` : "None"}</Row>
          <Row label="Limits">
            {m.limits.perTransfer} a transfer, {m.limits.dailyOut} a day
            {m.limits.tradeDaily ? `, trades ${m.limits.tradeDaily} a day` : ""}
            {m.limits.raisedUntil && (
              <>
                {" "}
                (raised until <When at={m.limits.raisedUntil} />)
              </>
            )}
          </Row>
        </Card>
        <Card className="flex flex-col gap-2 text-sm">
          <h3 className="font-medium text-text">BitKorra wallet (addresses only)</h3>
          {m.wallet ? (
            <ul className="flex flex-col gap-1">
              <li>
                Sepolia: <Mono>{m.wallet.evm}</Mono>
              </li>
              <li>
                Solana devnet: <Mono>{m.wallet.sol}</Mono>
              </li>
              <li>
                Bitcoin signet: <Mono>{m.wallet.btc}</Mono>
              </li>
            </ul>
          ) : (
            <p className="text-text-muted">No in-app wallet.</p>
          )}
          {m.linkedWallets.length > 0 && (
            <>
              <h3 className="pt-2 font-medium text-text">Linked wallets</h3>
              <ul className="flex flex-col gap-1">
                {m.linkedWallets.map((l) => (
                  <li key={l.address}>
                    <Mono>{l.address}</Mono> {l.nickname && <span className="text-text-muted">({l.nickname})</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </Section>
      <Section title="Naira activity">
        {m.naira.ops.length === 0 ? (
          <p className="text-sm text-text-muted">None.</p>
        ) : (
          <Table label="Naira activity" head={["When", "Kind", "Amount", "Other side", "Status"]}>
            {m.naira.ops.map((o) => (
              <tr key={o.opId}>
                <Td>
                  <When at={o.createdAt} />
                </Td>
                <Td>{o.kind}</Td>
                <Td>
                  {o.amount}
                  {o.fee && <span className="text-text-muted"> + {o.fee} fee</span>}
                </Td>
                <Td>{o.counterparty ? <Person person={o.user?.userId === u.profile.userId ? o.counterparty : o.user} /> : (o.bank ?? o.trade ?? "")}</Td>
                <Td>
                  <StatusWord status={o.status} />
                  {o.stuck && <StatusWord status="pending" label="stuck" />}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
      <Section title="Sends and swaps">
        {m.sends.length === 0 ? (
          <p className="text-sm text-text-muted">None.</p>
        ) : (
          <Table label="Sends and swaps" head={["When", "Kind", "Amount", "To", "Status"]}>
            {m.sends.map((s) => (
              <tr key={s.sendId}>
                <Td>
                  <When at={s.createdAt} />
                </Td>
                <Td>{s.nairaRole ? `${s.nairaRole} (naira)` : s.kind}</Td>
                <Td>{s.amount}</Td>
                <Td>
                  <Mono>{s.toAddress}</Mono>
                </Td>
                <Td>
                  <StatusWord status={s.status} />
                  {s.failureReason && <span className="block text-xs text-text-muted">{s.failureReason}</span>}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
      {m.approvals.length > 0 && (
        <Section title="Requests about them">
          <ul className="flex flex-col gap-2 text-sm">
            {m.approvals.map((a) => (
              <li key={a.approvalId} className="flex flex-wrap items-center gap-2">
                <StatusWord status={a.status} /> {a.summary}
                <span className="text-text-muted">
                  (<When at={a.requestedAt} />)
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

function Notes({ userId, notes }: { userId: string; notes: AdminUserView["notes"] }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const add = useAdminAction<{ text: string }>(`/api/admin/users/${userId}/notes`);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (text.trim().length < 2) return setError("Write a note first.");
    add.mutate({ text: text.trim() }, { onSuccess: () => setText(""), onError: (err) => setError(errorText(err)) });
  };
  return (
    <Section title="Admin notes">
      <p className="text-sm text-text-muted">Only admins see these. Notes can't be edited or deleted.</p>
      <form onSubmit={submit} className="flex flex-col gap-2">
        <Field label="New note" error={error ?? undefined}>
          {(p) => <textarea {...p} className={cn(inputClassName, "h-20 py-2")} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />}
        </Field>
        <Button type="submit" size="sm" variant="secondary" className="self-start" loading={add.isPending} loadingText="Saving…">
          Add note
        </Button>
      </form>
      <ul className="flex flex-col gap-2">
        {notes.map((n) => (
          <li key={n.noteId}>
            <Card padding="sm" className="flex flex-col gap-1 text-sm">
              <p className="whitespace-pre-wrap text-text">{n.text}</p>
              <p className="text-xs text-text-muted">
                {n.author?.name ?? "Admin"}, <When at={n.createdAt} />
              </p>
            </Card>
          </li>
        ))}
      </ul>
    </Section>
  );
}

const nairaInput = (p: Record<string, unknown>, value: string, set: (v: string) => void) => <Input {...p} inputMode="decimal" value={value} onChange={(e) => set(e.target.value)} placeholder="Amount in naira" />;

function UserActionDialog({ action, name, onClose, run }: { action: Action; name: string; onClose: () => void; run: (reason: string, extra: Record<string, unknown>) => Promise<unknown> }) {
  const [days, setDays] = useState<number>(7);
  const [direction, setDirection] = useState<"credit" | "debit">("credit");
  const [amount, setAmount] = useState("");
  const [lim, setLim] = useState({ perTransfer: "", dailyOut: "", tradePerOrder: "", tradeDaily: "", untilDays: "30" });
  const text: Record<Action["kind"], { title: string; description: string; confirm: string; destructive?: boolean }> = {
    logout: { title: `Log ${name} out of ${action.kind === "logout" ? action.label : ""}?`, description: "They'll need their email code to sign in again. Their BitKorra PIN on those devices stops working, as when they log out themselves.", confirm: "Log out", destructive: true },
    warn: { title: `Warn ${name}?`, description: "They get a notice that they broke our rules. Nothing else changes.", confirm: "Send warning" },
    suspend: { title: `Suspend ${name}?`, description: "They're logged out everywhere at once and can't sign in until the suspension ends.", confirm: `Suspend for ${days} days`, destructive: true },
    ban: { title: `Ban ${name}?`, description: "They're logged out everywhere at once and can't sign in again until the ban is lifted.", confirm: "Ban", destructive: true },
    unban: { title: `Let ${name} back in?`, description: "They can sign in again.", confirm: "Lift it" },
    freeze: { title: `Freeze ${name}'s money?`, description: "Right away, nothing can leave their account: no sends, swaps, naira transfers, payouts or trades. They can still receive. Unfreezing needs a second admin.", confirm: "Freeze money", destructive: true },
    unfreeze: { title: `Ask to unfreeze ${name}'s money?`, description: "This only asks. Another admin has to approve it before anything changes.", confirm: "Ask to unfreeze" },
    limits: { title: `Ask to raise ${name}'s naira limits?`, description: "Fill in only the limits to raise, in naira. Another admin has to approve it.", confirm: "Ask to raise" },
    adjust: { title: `Ask for a ledger adjustment for ${name}?`, description: "One balanced journal on their naira balance. Old entries are never changed. Another admin has to approve it.", confirm: "Ask for adjustment" },
  };
  const t = text[action.kind];
  const extra =
    action.kind === "suspend" ? (
      <Field label="How long">
        {(p) => (
          <select {...p} className={inputClassName} value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {SUSPENSION_DAYS.map((d) => (
              <option key={d} value={d}>
                {d} {d === 1 ? "day" : "days"}
              </option>
            ))}
          </select>
        )}
      </Field>
    ) : action.kind === "adjust" ? (
      <>
        <Field label="Direction">
          {(p) => (
            <select {...p} className={inputClassName} value={direction} onChange={(e) => setDirection(e.target.value as "credit" | "debit")}>
              <option value="credit">Add to their balance</option>
              <option value="debit">Take back from their balance</option>
            </select>
          )}
        </Field>
        <Field label="Amount (₦)">{(p) => nairaInput(p, amount, setAmount)}</Field>
      </>
    ) : action.kind === "limits" ? (
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Per transfer (₦)">{(p) => nairaInput(p, lim.perTransfer, (v) => setLim({ ...lim, perTransfer: v }))}</Field>
        <Field label="Out per 24 hours (₦)">{(p) => nairaInput(p, lim.dailyOut, (v) => setLim({ ...lim, dailyOut: v }))}</Field>
        <Field label="Per trade (₦)">{(p) => nairaInput(p, lim.tradePerOrder, (v) => setLim({ ...lim, tradePerOrder: v }))}</Field>
        <Field label="Trades per 24 hours (₦)">{(p) => nairaInput(p, lim.tradeDaily, (v) => setLim({ ...lim, tradeDaily: v }))}</Field>
        <Field label="For how many days">{(p) => <Input {...p} inputMode="numeric" value={lim.untilDays} onChange={(e) => setLim({ ...lim, untilDays: e.target.value })} />}</Field>
      </div>
    ) : undefined;
  return (
    <ReasonDialog
      title={t.title}
      description={t.description}
      confirmLabel={t.confirm}
      destructive={t.destructive}
      extra={extra}
      onClose={onClose}
      onConfirm={(reason) => run(reason, action.kind === "suspend" ? { days } : action.kind === "adjust" ? { direction, amount } : action.kind === "limits" ? lim : {})}
    />
  );
}
