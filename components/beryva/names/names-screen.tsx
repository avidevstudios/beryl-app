"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, BadgeCheck, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { SkeletonList } from "@/components/ui/skeleton";
import { NeverAskForKeys, TestnetBadge } from "@/components/beryva/testnet";
import { LockBadge } from "@/components/beryva/keys/parts";
import { ExplorerLink, TxStatusBadge } from "@/components/beryva/send/parts";
import { isLockedError, unlockPath, useAutoLock, useKeyStatus } from "@/hooks/beryva/use-keys";
import { newIdempotencyKey } from "@/hooks/beryva/use-send";
import { useDebounced, useSendStatus } from "@/hooks/beryva/use-swap";
import { api, ApiError } from "@/lib/api-client";
import { explorerAddressUrl, explorerTxUrl, NAME_SUFFIX, NAMES_PROGRAM_ID, SOLANA_FAUCET_URL } from "@/lib/beryva/names/config";
import { fullName, nameForRegistration } from "@/lib/beryva/names/rules";
import type { NameRecords } from "@/lib/beryva/names/program";
import { connectSolanaWallet, discoverSolanaWallets, signAndSendOnDevnet, solanaWalletErrorMessage } from "@/lib/wallet-auth/solana-wallet";

/**
 * Phase W-1: Wallet → Names. Beryl names (name.beryl) are accounts of the
 * Beryl Names program on Solana devnet, held by one of your Solana
 * wallets: the in-app Beryva wallet (confirmed with the Beryva lock on the
 * key page) or a Solana sign-in wallet such as Phantom (confirmed in that
 * wallet). Search, claim, set as primary, set records, transfer, release.
 *
 * Wallet area rules (DESIGN_SPEC.md section 9): solid surfaces, no glass,
 * test network and lock badges.
 */
type Source = "beryva" | "signin";

interface WalletRow {
  address: string;
  source: Source;
  primary: string | null;
  lamports: string | null;
  needsFaucet: boolean;
}

interface NameRow {
  name: string;
  owner: string;
  records: NameRecords;
  registeredAt: number;
  updatedAt: number;
  primaryOf: string | null;
}

type Lookup =
  | { status: "invalid" | "reserved"; name: string; message: string }
  | { status: "free"; name: string }
  | { status: "taken"; name: string; record: { owner: string } };

type Action = "register" | "transfer_name" | "update_records" | "set_primary" | "clear_primary" | "release";

const MINE = ["beryva", "names", "mine"] as const;
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const walletLabel = (w: WalletRow) => (w.source === "beryva" ? "BitKorra wallet" : `Sign-in wallet ${short(w.address)}`);

export function NamesScreen({ stepId }: { stepId: string | null }) {
  const status = useKeyStatus();
  const keyStatus = status.data?.status;
  useAutoLock(keyStatus?.unlock ?? null);
  const qc = useQueryClient();
  const mine = useQuery({ queryKey: MINE, queryFn: () => api.get<{ wallets: WalletRow[]; names: NameRow[] }>("/api/beryva/names/mine"), retry: false });
  const step = useSendStatus(stepId);
  const here = `/wallet/names${stepId ? `?step=${stepId}` : ""}`;
  const locked = Boolean(keyStatus?.hasWallet && !keyStatus.unlocked) || isLockedError(mine.error);
  const [done, setDone] = useState<{ text: string; signature: string } | null>(null);

  useEffect(() => {
    if (locked) window.location.replace(unlockPath(here));
  }, [locked, here]);

  // A change confirmed (from the key page): read the names again.
  const stepSend = step.data?.send;
  useEffect(() => {
    if (stepSend?.status === "confirmed" && stepSend.names) {
      void api.post("/api/beryva/names/refresh", { name: stepSend.names.name }).finally(() => void qc.invalidateQueries({ queryKey: MINE }));
    }
  }, [stepSend?.status, stepSend?.names, qc]);

  const afterExternal = async (name: string, text: string, signature: string) => {
    setDone({ text, signature });
    // Wallets answer as soon as they send; give the network a moment before reading it again.
    await new Promise((r) => setTimeout(r, 2500));
    await api.post("/api/beryva/names/refresh", { name }).catch(() => undefined);
    await qc.invalidateQueries({ queryKey: MINE });
  };

  const wallets = mine.data?.wallets ?? [];
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <a href="/wallet" className="inline-flex min-h-tap items-center gap-1.5 rounded text-sm font-medium text-text hover:underline">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" /> Wallet
        </a>
        <span className="flex-1" />
        <TestnetBadge />
        {keyStatus?.hasWallet && <LockBadge locked={locked} />}
      </div>
      <h1 className="font-display text-xl font-semibold text-text">Names</h1>
      <p className="text-sm text-text-muted">
        A {fullName("name")} is yours on the Solana network: people can send to it, and your profile shows it as verified when it&apos;s your primary name. Names are free;
        each one locks a little test SOL as rent, which comes back when you release it.
      </p>

      {stepSend && stepSend.names && (
        <Card className="flex flex-col gap-2" aria-live="polite">
          <span className="flex items-center gap-2 text-sm text-text">
            {fullName(stepSend.names.name)} <TxStatusBadge status={stepSend.status === "draft" ? "pending" : stepSend.status === "cancelled" ? "failed" : stepSend.status === "broadcasting" ? "pending" : stepSend.status} />
          </span>
          {stepSend.failure && <p className="text-sm text-text">{stepSend.failure}</p>}
          {stepSend.hash && <ExplorerLink href={explorerTxUrl(stepSend.hash)} name="Solana Explorer" />}
        </Card>
      )}
      {done && (
        <Card className="flex flex-col gap-2" aria-live="polite">
          <p className="text-sm text-text">{done.text}</p>
          <ExplorerLink href={explorerTxUrl(done.signature)} name="Solana Explorer" />
        </Card>
      )}

      {status.isLoading || locked || mine.isLoading ? (
        <SkeletonList rows={3} label="Loading your names" />
      ) : mine.error ? (
        <Notice tone="warning" title="Couldn't load your names">
          {mine.error instanceof ApiError ? mine.error.message : "Try again in a minute."}
        </Notice>
      ) : wallets.length === 0 ? (
        <Notice title="You need a Solana wallet first">
          Create your BitKorra wallet, or add a Solana wallet such as Phantom in{" "}
          <a href="/settings/sign-in" className="font-medium text-accent-text hover:underline">
            Settings, Sign-in
          </a>
          .
        </Notice>
      ) : (
        <>
          <FaucetNote wallets={wallets} />
          <SearchAndClaim wallets={wallets} onExternalDone={afterExternal} />
          <MyNames names={mine.data?.names ?? []} wallets={wallets} onExternalDone={afterExternal} />
        </>
      )}

      <p className="text-sm text-text-muted">
        Test network only (Solana devnet). The Beryl Names program is open source:{" "}
        <a href={explorerAddressUrl(NAMES_PROGRAM_ID)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-accent-text hover:underline">
          view it on Solana Explorer <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      </p>
      <NeverAskForKeys />
    </div>
  );
}

function FaucetNote({ wallets }: { wallets: WalletRow[] }) {
  const low = wallets.filter((w) => w.needsFaucet);
  if (low.length === 0) return null;
  return (
    <Notice tone="warning" title="Not enough devnet SOL">
      {low.map(walletLabel).join(", ")} {low.length === 1 ? "needs" : "need"} a little test SOL to pay for names. Get it free from the{" "}
      <a href={SOLANA_FAUCET_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-accent-text hover:underline">
        Solana faucet
        <span className="sr-only"> (opens in a new tab)</span>
      </a>{" "}
      (pick devnet), then come back.
    </Notice>
  );
}

/** Runs one action from the chosen wallet: the key page for the Beryva wallet, the wallet itself for a sign-in wallet. */
function useNameAction(onExternalDone: (name: string, text: string, signature: string) => Promise<void>) {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; faucet?: boolean } | null>(null);

  const run = async (key: string, wallet: WalletRow, body: { action: Action; name: string; newOwner?: string; records?: Partial<NameRecords> }, doneText: string) => {
    setPending(key);
    setError(null);
    try {
      if (wallet.source === "beryva") {
        const res = await api.post<{ send: { sendId: string } }>("/api/beryva/names/actions", { ...body, wallet: "beryva", idempotencyKey: newIdempotencyKey() });
        window.location.assign(`/wallet/keys/send/${res.send.sendId}`);
        return;
      }
      const res = await api.post<{ message: string }>("/api/beryva/names/actions", { ...body, wallet: wallet.address });
      const found = (await discoverSolanaWallets()).filter((w) => w.canSend);
      if (found.length === 0) throw new ApiError(400, "No Solana wallet in this browser can send this. Open Phantom or another Solana wallet and try again.");
      let sent = false;
      for (const w of found) {
        const account = await connectSolanaWallet(w);
        if (account.address !== wallet.address) continue;
        const signature = await signAndSendOnDevnet(w, account, res.message);
        sent = true;
        await onExternalDone(body.name, doneText, signature);
        break;
      }
      if (!sent) throw new ApiError(400, `Switch your wallet to ${short(wallet.address)} and try again.`);
    } catch (err) {
      if (err instanceof ApiError) setError({ message: err.message, faucet: err.code === "needs_sol" });
      else setError({ message: solanaWalletErrorMessage(err) });
    } finally {
      setPending(null);
    }
  };
  return { run, pending, error };
}

function ActionError({ error }: { error: { message: string; faucet?: boolean } | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-sm text-error">
      {error.message}{" "}
      {error.faucet && (
        <a href={SOLANA_FAUCET_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-accent-text hover:underline">
          Open the faucet<span className="sr-only"> (opens in a new tab)</span>
        </a>
      )}
    </p>
  );
}

function WalletPicker({ wallets, value, onChange }: { wallets: WalletRow[]; value: string; onChange: (v: string) => void }) {
  const id = useId();
  if (wallets.length <= 1) return null;
  return (
    <span className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-text">
        Hold it in
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="h-11 rounded border-hairline border-border-control bg-surface px-3 text-sm text-text">
        {wallets.map((w) => (
          <option key={w.address} value={w.address}>
            {walletLabel(w)}
          </option>
        ))}
      </select>
    </span>
  );
}

function SearchAndClaim({ wallets, onExternalDone }: { wallets: WalletRow[]; onExternalDone: (name: string, text: string, signature: string) => Promise<void> }) {
  const [typed, setTyped] = useState("");
  const [walletAddr, setWalletAddr] = useState(wallets[0]!.address);
  const debounced = useDebounced(typed.trim(), 350);
  const local = nameForRegistration(debounced);
  const lookup = useQuery({
    queryKey: ["beryva", "names", "lookup", local.name],
    queryFn: () => api.get<{ lookup: Lookup }>(`/api/beryva/names/lookup?name=${encodeURIComponent(local.name)}`),
    enabled: debounced.length > 0 && !local.problem,
    retry: false,
  });
  const action = useNameAction(onExternalDone);
  const wallet = wallets.find((w) => w.address === walletAddr) ?? wallets[0]!;
  const result = local.problem ? null : lookup.data?.lookup;

  const claim = (e: FormEvent) => {
    e.preventDefault();
    if (result?.status !== "free") return;
    void action.run("claim", wallet, { action: "register", name: result.name }, `${fullName(result.name)} is being claimed. It shows here once the network confirms it.`);
  };

  return (
    <Card as="section" aria-labelledby="claim-title" className="flex flex-col gap-3">
      <h2 id="claim-title" className="font-medium text-text">
        Find a name
      </h2>
      <form onSubmit={claim} className="flex flex-col gap-3" noValidate>
        <Field label="Name" hint="3 to 32 lowercase letters, numbers or hyphens.">
          {(p) => (
          <span className="flex items-center gap-2">
            <Input {...p} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} placeholder="yourname" maxLength={40} />
            <span className="text-sm text-text-muted">{NAME_SUFFIX}</span>
          </span>
          )}
        </Field>
        <p aria-live="polite" className="text-sm">
          {debounced.length === 0 ? null : local.problem && local.problem !== "reserved" ? (
            <span className="text-text">{lookupProblem(local.problem)}</span>
          ) : local.problem === "reserved" ? (
            <span className="text-text">That name is reserved.</span>
          ) : lookup.isLoading ? (
            <span className="text-text-muted">Checking…</span>
          ) : lookup.error ? (
            <span className="text-text">{lookup.error instanceof ApiError ? lookup.error.message : "Couldn't check that name. Try again."}</span>
          ) : result?.status === "free" ? (
            <span className="font-medium text-success">{fullName(result.name)} is free.</span>
          ) : result?.status === "taken" ? (
            <span className="text-text">
              {fullName(result.name)} is taken{wallets.some((w) => w.address === result.record.owner) ? " (it's yours)" : ""}.
            </span>
          ) : result ? (
            <span className="text-text">{result.message}</span>
          ) : null}
        </p>
        {result?.status === "free" && (
          <>
            <WalletPicker wallets={wallets} value={walletAddr} onChange={setWalletAddr} />
            <Button type="submit" size="lg" className="self-start" loading={action.pending === "claim"} loadingText={wallet.source === "beryva" ? "Preparing…" : "Check your wallet…"}>
              Claim {fullName(result.name)}
            </Button>
          </>
        )}
        <ActionError error={action.error} />
      </form>
    </Card>
  );
}

function lookupProblem(p: string): string {
  if (p === "too_short") return "A name has at least 3 characters.";
  if (p === "too_long") return "A name has at most 32 characters.";
  if (p === "edge_hyphen") return "A name can't start or end with a hyphen.";
  return "Use only lowercase letters, numbers and hyphens.";
}

function MyNames({ names, wallets, onExternalDone }: { names: NameRow[]; wallets: WalletRow[]; onExternalDone: (name: string, text: string, signature: string) => Promise<void> }) {
  if (names.length === 0) {
    return (
      <Card as="section" aria-labelledby="mine-title" className="flex flex-col gap-1">
        <h2 id="mine-title" className="font-medium text-text">
          Your names
        </h2>
        <p className="text-sm text-text-muted">You don&apos;t have a name yet.</p>
      </Card>
    );
  }
  return (
    <section aria-labelledby="mine-title" className="flex flex-col gap-3">
      <h2 id="mine-title" className="font-medium text-text">
        Your names
      </h2>
      {names.map((n) => (
        <NameCard key={n.name} row={n} wallet={wallets.find((w) => w.address === n.owner)!} onExternalDone={onExternalDone} />
      ))}
    </section>
  );
}

type Panel = null | "records" | "transfer" | "release";

function NameCard({ row, wallet, onExternalDone }: { row: NameRow; wallet: WalletRow; onExternalDone: (name: string, text: string, signature: string) => Promise<void> }) {
  const [panel, setPanel] = useState<Panel>(null);
  const [records, setRecords] = useState({ evm: row.records.evm ?? "", sol: row.records.sol ?? "", btc: row.records.btc ?? "", avatar: row.records.avatar ?? "" });
  const [newOwner, setNewOwner] = useState("");
  const action = useNameAction(onExternalDone);
  const isPrimary = row.primaryOf === row.owner;
  const name = fullName(row.name);
  if (!wallet) return null;

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-text">{name}</span>
        {isPrimary && (
          <Badge tone="success" icon={<BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />}>
            Primary
          </Badge>
        )}
        <span className="flex-1" />
        <span className="text-xs text-text-muted">{walletLabel(wallet)}</span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-text-muted">Ethereum</dt>
        <dd className="break-all font-mono text-text">{row.records.evm ?? "Not set"}</dd>
        <dt className="text-text-muted">Solana</dt>
        <dd className="break-all font-mono text-text">{row.records.sol ?? `${short(row.owner)} (holder)`}</dd>
        <dt className="text-text-muted">Bitcoin</dt>
        <dd className="break-all font-mono text-text">{row.records.btc ?? "Not set"}</dd>
        <dt className="text-text-muted">Avatar</dt>
        <dd className="break-all text-text">{row.records.avatar ?? "Not set"}</dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        {isPrimary ? (
          <Button size="sm" variant="secondary" loading={action.pending === "clear"} onClick={() => void action.run("clear", wallet, { action: "clear_primary", name: row.name }, `${name} is no longer your primary name.`)}>
            Stop using as primary
          </Button>
        ) : (
          <Button size="sm" variant="secondary" loading={action.pending === "primary"} onClick={() => void action.run("primary", wallet, { action: "set_primary", name: row.name }, `${name} is now your primary name.`)}>
            Set as primary
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => setPanel(panel === "records" ? null : "records")}>
          Edit records
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setPanel(panel === "transfer" ? null : "transfer")}>
          Transfer
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setPanel(panel === "release" ? null : "release")}>
          Release
        </Button>
      </div>

      {panel === "records" && (
        <form
          className="flex flex-col gap-2"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void action.run("records", wallet, { action: "update_records", name: row.name, records }, `The records of ${name} are being updated.`);
          }}
        >
          <Field label="Ethereum address (Sepolia)">
            {(p) => <Input {...p} value={records.evm} onChange={(e) => setRecords({ ...records, evm: e.target.value })} spellCheck={false} placeholder="0x…" />}
          </Field>
          <Field label="Solana address" hint="Empty: payments go to the wallet that holds the name.">
            {(p) => <Input {...p} value={records.sol} onChange={(e) => setRecords({ ...records, sol: e.target.value })} spellCheck={false} />}
          </Field>
          <Field label="Bitcoin address (signet)">
            {(p) => <Input {...p} value={records.btc} onChange={(e) => setRecords({ ...records, btc: e.target.value })} spellCheck={false} placeholder="tb1…" />}
          </Field>
          <Field label="Avatar link" hint="An https:// or ipfs:// link.">
            {(p) => <Input {...p} value={records.avatar} onChange={(e) => setRecords({ ...records, avatar: e.target.value })} spellCheck={false} />}
          </Field>
          <p className="text-sm text-text-muted">Anyone can read a name&apos;s records.</p>
          <Button type="submit" className="self-start" loading={action.pending === "records"}>
            Save records
          </Button>
        </form>
      )}

      {panel === "transfer" && (
        <form
          className="flex flex-col gap-2"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void action.run("transfer", wallet, { action: "transfer_name", name: row.name, newOwner: newOwner.trim() }, `${name} is being transferred.`);
          }}
        >
          <Field label="New owner's Solana address">
            {(p) => <Input {...p} value={newOwner} onChange={(e) => setNewOwner(e.target.value)} spellCheck={false} />}
          </Field>
          <Notice tone="warning" title="Transfer for good">
            Only the new owner can give {name} back. Its records are cleared, and it stops being your primary name.
          </Notice>
          <Button type="submit" variant="destructive" className="self-start" disabled={!newOwner.trim()} loading={action.pending === "transfer"}>
            Transfer {name}
          </Button>
        </form>
      )}

      {panel === "release" && (
        <div className="flex flex-col gap-2">
          <Notice tone="warning" title={`Release ${name}?`}>
            Anyone can claim it after this. Its rent comes back to your wallet{isPrimary ? ", and it stops being your primary name" : ""}.
          </Notice>
          <span className="flex gap-2">
            <Button variant="destructive" loading={action.pending === "release"} onClick={() => void action.run("release", wallet, { action: "release", name: row.name }, `${name} is being released.`)}>
              Release {name}
            </Button>
            <Button variant="ghost" onClick={() => setPanel(null)}>
              Keep it
            </Button>
          </span>
        </div>
      )}
      <ActionError error={action.error} />
    </Card>
  );
}
