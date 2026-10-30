"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Fingerprint } from "lucide-react";
import type { Hex } from "viem";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { NeverAskForKeys } from "@/components/beryva/testnet";
import { useKeyContext } from "@/components/beryva/keys/lock-check";
import { PinField, errorText } from "@/components/beryva/keys/parts";
import { IRREVERSIBLE, ReviewList, ReviewRow } from "@/components/beryva/send/parts";
import { api, ApiError } from "@/lib/api-client";
import { keys } from "@/lib/beryva/keys/key-client";
import { confirmSendWithPasskey, confirmSendWithPin, registerBtcChange, signAndSubmit } from "@/lib/beryva/keys/send-flows";
import { passkeysSupported, PasskeyCancelledError } from "@/lib/beryva/keys/webauthn";
import { describeEvm } from "@/lib/beryva/tx/evm";
import { describeSol, decodeSolMessage } from "@/lib/beryva/tx/sol";
import { describeBtc } from "@/lib/beryva/tx/btc";
import { formatAmount } from "@/lib/beryva/units";
import { WALLET_NETWORKS, walletAsset } from "@/lib/beryva/networks";
import { PIN_LENGTH } from "@/lib/beryva/keys/slots";
import { PIN_LIMITS } from "@/lib/beryva/limits";
import { PREPARE_FRESH_SECONDS, SOL_SIGNATURE_FEE } from "@/lib/beryva/send-config";
import { checkNameMessage, type NameIntent } from "@/lib/beryva/names/tx";
import { fullName } from "@/lib/beryva/names/rules";
import type { NameStepView, PreparedSendView, SendView } from "@/types/beryva";
import { checkTipsMessage, type TipsIntent } from "@/lib/beryva/creator/solana";
import { evmSignerOf, sameCreatorCall, type EvmCreatorIntent } from "@/lib/beryva/creator/evm";
import type { CreatorIntent } from "@/lib/beryva/keys/sign";
import { CreatorRows, CREATOR_WARNING } from "@/components/beryva/creator/confirm-rows";
import { P2pRows, P2P_WARNING } from "@/components/beryva/p2p/confirm-rows";
import { checkEscrowMessage, type EscrowIntent } from "@/lib/beryva/p2p/solana";
import { evmEscrowSignerOf, sameEscrowCall, type EvmEscrowIntent } from "@/lib/beryva/p2p/evm";
import type { P2pIntent } from "@/lib/beryva/keys/sign";

/**
 * Phase I-5: the confirm key page (docs/beryva-key-design.md 6.3). It
 * shows what will actually be signed, read from the unsigned transaction
 * itself (not from the server's description), and refuses to go on if the
 * two differ. The Beryva lock replaces the buttons in place
 * (DESIGN_SPEC.md section 9, rule 2): the PIN or a passkey confirms this
 * transaction only, the key worker signs it and forgets the wallet, and
 * the server relays it.
 *
 * Key pages allow no outside images (stricter CSP), so the recipient shows
 * with initials instead of their photo.
 *
 * Phase I-6: Beryva Swap steps use this page too. A swap shows what goes
 * in, the least that comes out, that it pays out to this wallet and its
 * deadline; an approval shows that Beryva Swap may then take exactly that
 * much USDC. Both are read from the transaction, like a send.
 *
 * Phase I-7: selling crypto for naira sends it to Beryva's test treasury
 * through this page; it says so, and goes back to the naira receipt.
 *
 * Phase W-1: Beryl Names actions too. The page reads the transaction back
 * (lib/beryva/names/tx.ts: one Beryl Names instruction, that name, this
 * wallet, the reviewed new owner or records) before it offers the lock.
 *
 * Phase W-2: tips, paid-post purchases and paid-post changes. The page
 * rebuilds the reviewed intent's transaction and compares it with the bytes
 * (Solana: checkTipsMessage; Sepolia: sameCreatorCall), and shows the
 * action from that intent only once they match.
 */
interface Decoded {
  kind: "transfer" | "approve" | "swap" | "name" | "creator" | "p2p";
  to: string;
  amount: bigint;
  fee: bigint;
  minOut?: bigint;
  recipient?: string;
  deadline?: number;
  intent?: NameIntent;
  creator?: CreatorIntent;
  p2p?: P2pIntent;
}

function nameIntent(n: NameStepView): NameIntent {
  return { action: n.action, name: n.name, owner: n.owner, newOwner: n.newOwner ?? null, records: n.records ?? null, withPrimary: Boolean(n.withPrimary) };
}

/** Phase W-1: a Beryl Names step, read back from its bytes. Null when it isn't exactly the reviewed action. */
async function decodeName(p: PreparedSendView): Promise<Decoded | null> {
  if (p.send.asset !== "SOL" || !p.send.names) return null;
  const intent = nameIntent(p.send.names);
  const check = await checkNameMessage(decodeSolMessage(p.unsigned.payload), intent);
  if (!check.ok || check.from !== p.send.from) return null;
  return { kind: "name", to: p.send.to, amount: 0n, fee: SOL_SIGNATURE_FEE, intent };
}

/** Phase W-2: a creator step, read back from its bytes. Null when it isn't exactly the reviewed intent from this wallet. */
async function decodeCreator(p: PreparedSendView): Promise<Decoded | null> {
  const c = p.send.creator;
  if (!c) return null;
  if (c.chain === "solana") {
    const intent = c.intent as unknown as TipsIntent;
    const check = await checkTipsMessage(decodeSolMessage(p.unsigned.payload), intent);
    if (!check.ok || check.from !== p.send.from) return null;
    return { kind: "creator", to: p.send.to, amount: BigInt(p.send.amount), fee: SOL_SIGNATURE_FEE, creator: { chain: "solana", intent } };
  }
  const intent = c.intent as unknown as EvmCreatorIntent;
  const d = describeEvm(p.unsigned.payload as Hex);
  if (d.kind !== "creator" || !sameCreatorCall(d.call, intent) || evmSignerOf(intent).toLowerCase() !== p.send.from.toLowerCase()) return null;
  return { kind: "creator", to: d.to, amount: d.amount, fee: d.maxFee, creator: { chain: "sepolia", intent } };
}

/** Phase I-8: a P2P escrow step, read back from its bytes. Null when it isn't exactly the reviewed intent from this wallet. */
async function decodeP2p(p: PreparedSendView): Promise<Decoded | null> {
  const c = p.send.p2p;
  if (!c) return null;
  if (c.chain === "solana") {
    const intent = c.intent as unknown as EscrowIntent;
    const check = await checkEscrowMessage(decodeSolMessage(p.unsigned.payload), intent);
    if (!check.ok || check.from !== p.send.from) return null;
    return { kind: "p2p", to: p.send.to, amount: BigInt(p.send.amount), fee: SOL_SIGNATURE_FEE, p2p: { chain: "solana", intent } };
  }
  const intent = c.intent as unknown as EvmEscrowIntent;
  const d = describeEvm(p.unsigned.payload as Hex);
  if (d.kind !== "p2p" || !sameEscrowCall(d.call, intent) || evmEscrowSignerOf(intent).toLowerCase() !== p.send.from.toLowerCase()) return null;
  return { kind: "p2p", to: d.to, amount: d.amount, fee: d.maxFee, p2p: { chain: "sepolia", intent } };
}

function decode(p: PreparedSendView): Decoded {
  const s = p.send;
  if (s.asset === "ETH" || s.asset === "USDC") {
    const d = describeEvm(p.unsigned.payload as Hex);
    if (d.asset !== s.asset || d.kind !== s.kind) throw new Error("asset");
    if (d.kind === "swap") return { kind: "swap", to: d.to, amount: d.amount, fee: d.maxFee, minOut: d.minOut, recipient: d.recipient, deadline: d.deadline };
    return { kind: d.kind, to: d.to, amount: d.amount, fee: d.maxFee };
  }
  if (s.asset === "SOL") {
    const d = describeSol(decodeSolMessage(p.unsigned.payload));
    if (d.from !== s.from) throw new Error("from");
    return { kind: "transfer", to: d.to, amount: d.lamports, fee: d.fee };
  }
  const d = describeBtc(p.unsigned.payload, p.ownBtc ?? []);
  if (d.txid !== p.unsigned.intentHash) throw new Error("txid");
  return { kind: "transfer", to: d.to, amount: d.amount, fee: d.fee };
}

function matches(p: PreparedSendView, d: Decoded): boolean {
  const same = d.to.toLowerCase() === p.send.to.toLowerCase() && d.amount.toString() === p.send.amount;
  if (d.kind !== "swap") return same;
  // A swap must keep the reviewed minimum and pay out to this wallet.
  return same && d.minOut?.toString() === p.send.swap?.minOut && d.recipient?.toLowerCase() === p.send.from.toLowerCase();
}

const AFTER: Record<Decoded["kind"], { button: string; again: string; againHref: string; cancel: string }> = {
  transfer: { button: "Confirm and send", again: "Start a new send", againHref: "/wallet/send", cancel: "Cancel send" },
  swap: { button: "Confirm and swap", again: "Start a new swap", againHref: "/wallet/swap", cancel: "Cancel swap" },
  approve: { button: "Confirm approval", again: "Back to Swap", againHref: "/wallet/swap?from=usdc", cancel: "Cancel approval" },
  name: { button: "Confirm", again: "Back to Names", againHref: "/wallet/names", cancel: "Cancel" },
  creator: { button: "Confirm", again: "Back to your creator page", againHref: "/wallet/creator", cancel: "Cancel" },
  p2p: { button: "Confirm", again: "Back to P2P", againHref: "/wallet/p2p", cancel: "Cancel" },
};

type Stage = { kind: "loading" } | { kind: "ready" } | { kind: "sending" } | { kind: "done"; send: SendView } | { kind: "blocked"; message: string; sendKind?: SendView["kind"] };

export function SendConfirm({ userId, sendId }: { userId: string; sendId: string }) {
  const { ctx, error: ctxError, reload } = useKeyContext(userId);
  const [prepared, setPrepared] = useState<{ view: PreparedSendView; decoded: Decoded; at: number } | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: "loading" });
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"pin" | "passkey" | null>(null);

  const prepare = useCallback(async (): Promise<{ view: PreparedSendView; decoded: Decoded; at: number } | null> => {
    try {
      const view = await api.post<PreparedSendView>(`/api/beryva/sends/${sendId}/prepare`);
      let decoded: Decoded | null;
      try {
        decoded = view.send.kind === "name" ? await decodeName(view) : view.send.kind === "creator" ? await decodeCreator(view) : view.send.kind === "p2p" ? await decodeP2p(view) : decode(view);
      } catch {
        decoded = null;
      }
      if (!decoded) {
        setStage({ kind: "blocked", message: "This transaction isn't one BitKorra can show you clearly, so it won't be signed. Start again.", sendKind: view.send.kind });
        return null;
      }
      if (decoded.kind !== "name" && decoded.kind !== "creator" && decoded.kind !== "p2p" && !matches(view, decoded)) {
        setStage({ kind: "blocked", message: "The transaction doesn't match the send you reviewed, so it won't be signed. Start again.", sendKind: view.send.kind });
        return null;
      }
      const next = { view, decoded, at: Date.now() };
      setPrepared(next);
      setStage({ kind: "ready" });
      return next;
    } catch (err) {
      setStage({ kind: "blocked", message: errorText(err, "Couldn't get this send ready. Try again.") });
      return null;
    }
  }, [sendId]);

  useEffect(() => {
    void prepare();
  }, [prepare]);

  if (ctxError) return <p role="alert" className="text-sm text-danger">{ctxError}</p>;
  if (stage.kind === "blocked") {
    const after = AFTER[stage.sendKind ?? "transfer"];
    return (
      <Card className="flex flex-col gap-3">
        <p role="alert" className="text-sm text-text">
          {stage.message}
        </p>
        <a href={after.againHref} className="inline-flex h-11 items-center self-start rounded border-hairline border-border-control px-4 text-sm font-medium text-text hover:bg-surface-raised">
          {after.again}
        </a>
      </Card>
    );
  }
  if (!ctx || !prepared || stage.kind === "loading") return <p className="text-sm text-text-muted">Getting the transaction ready…</p>;

  const s = prepared.view.send;
  const meta = walletAsset(s.asset)!;
  const net = WALLET_NETWORKS[meta.network];
  const feeText = `${formatAmount(prepared.decoded.fee, net.feeDecimals, 9)} ${net.feeSymbol}`;
  const sameCoin = net.feeSymbol === meta.symbol;
  const device = ctx.status.device;
  const canPasskey = ctx.status.passkeyCount > 0 && passkeysSupported();
  const lockedUntil = device?.lockedUntil ?? null;
  const kind = prepared.decoded.kind;
  const after = AFTER[kind];

  /** The lock check opened the wallet in the worker: register the change address if needed, sign, relay. */
  const finish = async (current: { view: PreparedSendView; decoded: Decoded }) => {
    setStage({ kind: "sending" });
    if (!ctx.status.btcChangeRegistered) await registerBtcChange(userId);
    const res = await signAndSubmit<{ send: SendView }>(sendId, {
      asset: s.asset,
      payload: current.view.unsigned.payload,
      intentHash: current.view.unsigned.intentHash,
      expect:
        current.view.send.kind === "transfer"
          ? { to: current.view.send.to, amount: current.view.send.amount }
          : current.view.send.kind === "name" && current.view.send.names
            ? { to: current.view.send.to, amount: "0", kind: "name", name: nameIntent(current.view.send.names) }
            : current.view.send.kind === "creator" && current.decoded.creator
              ? { to: current.view.send.to, amount: current.view.send.amount, kind: "creator", creator: current.decoded.creator }
              : current.view.send.kind === "p2p" && current.decoded.p2p
                ? { to: current.view.send.to, amount: current.view.send.amount, kind: "p2p", p2p: current.decoded.p2p }
              : { to: current.view.send.to, amount: current.view.send.amount, kind: current.view.send.kind as "approve" | "swap", minOut: current.view.send.swap?.minOut },
    });
    if (res.send.status === "failed") {
      setStage({ kind: "done", send: res.send });
      return;
    }
    // Phase W-1: back to Names, which follows the change until it confirms.
    if (res.send.kind === "name") window.location.assign(`/wallet/names?step=${res.send.sendId}`);
    // Phase W-2: a tip or purchase goes to its payment page (the next step or the receipt); a paid-post step to the creator page.
    // Phase I-8: back to the order, which follows the step until it confirms.
    else if (res.send.kind === "p2p" && res.send.p2p) window.location.assign(`/wallet/p2p/order/${res.send.p2p.orderId}`);
    else if (res.send.kind === "creator") window.location.assign(res.send.creator?.paymentId ? `/wallet/creator/pay/${res.send.creator.paymentId}` : `/wallet/creator?step=${res.send.sendId}`);
    // Phase I-6: after an approval, back to the swap (which follows it until it confirms).
    else if (res.send.kind === "approve") window.location.assign(`/wallet/swap?approval=${res.send.sendId}`);
    // Phase I-7: a sale for naira goes back to its naira receipt.
    else if (res.send.naira) window.location.assign(`/wallet/naira/op/${res.send.naira.opId}?done=1`);
    else window.location.assign(res.send.transferId ? `/wallet/tx/${res.send.transferId}?sent=1` : "/wallet/history");
  };

  /** Solana's blockhash and gas prices go stale: rebuild before the lock check, and stop if what's paid changed. */
  const fresh = async () => {
    if (Date.now() - prepared.at < PREPARE_FRESH_SECONDS * 1000 && s.asset !== "SOL") return prepared;
    const next = await prepare();
    if (!next) return null;
    if (next.view.send.amount !== s.amount) {
      setError("The amount changed because the network fee changed. Check it and confirm again.");
      return null;
    }
    return next;
  };

  const fail = async (err: unknown) => {
    await keys.wipe().catch(() => undefined);
    setStage({ kind: "ready" });
    if (err instanceof PasskeyCancelledError) setError("The passkey request was cancelled. Nothing was sent.");
    else if (err instanceof ApiError && (err.code === "pin_locked" || err.code === "pin_disabled")) {
      await reload();
      setError(err.message);
    } else setError(errorText(err, "That didn't work. Nothing was sent. Try again."));
  };

  const submitPin = async (e: FormEvent) => {
    e.preventDefault();
    if (!ctx.local || pin.length !== PIN_LENGTH) {
      setError(`Enter your ${PIN_LENGTH}-digit PIN.`);
      return;
    }
    setPending("pin");
    setError(null);
    try {
      const current = await fresh();
      if (!current) return;
      const result = await confirmSendWithPin({ userId, deviceId: ctx.local.deviceId, pin, sendId, intentHash: current.view.unsigned.intentHash });
      setPin("");
      if (!result.ok) {
        await keys.wipe().catch(() => undefined);
        if ("wrongPin" in result) {
          const left = result.device.attemptsLeft;
          setError(
            result.device.pinDisabled
              ? `That PIN was wrong ${PIN_LIMITS.wipeAfter} times, so it no longer works on this device. Nothing was sent.`
              : `That PIN isn't right. Nothing was sent. ${left} ${left === 1 ? "try" : "tries"} left before the PIN stops working on this device.`
          );
          await reload();
        }
        return;
      }
      await finish(current);
    } catch (err) {
      setPin("");
      await fail(err);
    } finally {
      setPending(null);
    }
  };

  const usePasskey = async () => {
    setPending("passkey");
    setError(null);
    try {
      const current = await fresh();
      if (!current) return;
      const result = await confirmSendWithPasskey({
        userId,
        sendId,
        intentHash: current.view.unsigned.intentHash,
        deviceId: ctx.local?.deviceId ?? null,
        hasGateSlot: Boolean(ctx.local?.hasGateSlot && device?.gateSet),
      });
      if (!result.ok) {
        await keys.wipe().catch(() => undefined);
        setError(
          "reason" in result && result.reason === "no_gate"
            ? "This passkey can't confirm sends on this device yet. Use your PIN, then turn on passkey sends in BitKorra security."
            : "This device didn't give the passkey's secret, so it can't confirm sends here. Use your PIN instead."
        );
        return;
      }
      await finish(current);
    } catch (err) {
      await fail(err);
    } finally {
      setPending(null);
    }
  };

  if (stage.kind === "done") {
    return (
      <Card className="flex flex-col gap-3">
        <h2 className="font-medium text-text">It wasn&apos;t sent</h2>
        <p role="alert" className="text-sm text-text">
          {stage.send.failure ?? "The network refused it. Nothing left your wallet."}
        </p>
        <a href={after.againHref} className="inline-flex h-11 items-center self-start rounded bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover">
          Try again
        </a>
      </Card>
    );
  }

  const sending = stage.kind === "sending";
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text">This is what your BitKorra wallet will sign.</p>
      {kind === "p2p" && prepared.decoded.p2p ? (
        <P2pRows p2p={prepared.decoded.p2p} send={s} feeText={feeText} />
      ) : kind === "creator" && prepared.decoded.creator ? (
        <CreatorRows creator={prepared.decoded.creator} send={s} feeText={feeText} />
      ) : kind === "name" && prepared.decoded.intent ? (
        <NameRows intent={prepared.decoded.intent} network={s.network} feeText={feeText} />
      ) : kind === "swap" ? (
        <SwapRows decoded={prepared.decoded} send={s} feeText={feeText} />
      ) : kind === "approve" ? (
        <ReviewList>
          <ReviewRow label="Allow" large>
            {formatAmount(prepared.decoded.amount, meta.decimals, 9)} <span className="text-base text-text-muted">USDC</span>
          </ReviewRow>
          <ReviewRow label="To be used by">
            <span className="flex flex-col gap-1">
              <span>BitKorra Swap</span>
              <code className="break-all font-mono text-sm">{prepared.decoded.to}</code>
            </span>
          </ReviewRow>
          <ReviewRow label="What it does">Lets BitKorra Swap take exactly this much test USDC for your swap. Nothing moves now.</ReviewRow>
          <ReviewRow label="Network">{s.network}</ReviewRow>
          <ReviewRow label="Network fee">Up to {feeText}</ReviewRow>
        </ReviewList>
      ) : (
      <ReviewList>
        <ReviewRow label="To">
          <span className="flex flex-col gap-2">
            {s.naira?.role === "sell" && <span className="font-medium">BitKorra&apos;s test treasury, for your naira sale</span>}
            {s.recipientName && <span className="font-medium">{s.recipientName}</span>}
            {s.recipient && (
              <span className="flex items-center gap-2">
                <Avatar src={null} name={s.recipient.name} size="md" />
                <span className="flex flex-col">
                  <span className="font-medium">{s.recipient.name}</span>
                  <span className="text-xs text-text-muted">@{s.recipient.username}</span>
                </span>
              </span>
            )}
            <code className="break-all font-mono text-sm">{prepared.decoded.to}</code>
          </span>
        </ReviewRow>
        <ReviewRow label="Network">{s.network}</ReviewRow>
        <ReviewRow label="Amount" large>
          {formatAmount(prepared.decoded.amount, meta.decimals, 9)} <span className="text-base text-text-muted">{meta.symbol}</span>
        </ReviewRow>
        <ReviewRow label="Network fee">Up to {feeText}</ReviewRow>
        <ReviewRow label="Total">
          {sameCoin ? `Up to ${formatAmount(prepared.decoded.amount + prepared.decoded.fee, meta.decimals, 9)} ${meta.symbol}` : `${formatAmount(prepared.decoded.amount, meta.decimals, 9)} ${meta.symbol} plus up to ${feeText}`}
        </ReviewRow>
        <ReviewRow label="Estimated time">{s.estimatedTime}</ReviewRow>
      </ReviewList>
      )}
      <Notice tone="warning" title="Check before you confirm">
        {kind === "transfer"
          ? IRREVERSIBLE
          : kind === "swap"
            ? "Swaps can't be reversed."
            : kind === "name"
              ? NAME_WARNING[prepared.decoded.intent?.action ?? "register"]
              : kind === "p2p"
                ? P2P_WARNING[(prepared.decoded.p2p?.intent.action ?? "fund") as keyof typeof P2P_WARNING]
                : kind === "creator"
                ? CREATOR_WARNING[(prepared.decoded.creator?.intent.action ?? "tip") as keyof typeof CREATOR_WARNING]
                : "Approvals stay until they're used by a swap."}{" "}
        This is a test network: nothing here has real money value.
      </Notice>

      <Card className="flex flex-col gap-3">
        {sending ? (
          <p role="status" className="text-sm text-text">
            Signing and sending…
          </p>
        ) : ctx.pinUsable ? (
          <form onSubmit={(e) => void submitPin(e)} className="flex flex-col gap-3" noValidate>
            {lockedUntil && (
              <Notice tone="warning" title="Too many wrong PINs">
                Try again after {new Date(lockedUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.
              </Notice>
            )}
            <PinField label="BitKorra PIN" value={pin} onChange={setPin} error={error} autoFocus disabled={Boolean(lockedUntil) || pending !== null} />
            <div className="flex flex-wrap gap-2">
              {!lockedUntil && (
                <Button type="submit" size="lg" loading={pending === "pin"} loadingText="Checking…" disabled={pending === "passkey"}>
                  {after.button}
                </Button>
              )}
              {canPasskey && (
                <Button type="button" size="lg" variant="secondary" onClick={() => void usePasskey()} loading={pending === "passkey"} loadingText="Waiting for passkey…">
                  <Fingerprint className="h-5 w-5" aria-hidden="true" /> Use a passkey
                </Button>
              )}
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-text">{canPasskey ? "Confirm with your passkey." : "Your PIN isn't on this device, and there's no passkey to use here."}</p>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            {canPasskey ? (
              <Button size="lg" onClick={() => void usePasskey()} loading={pending === "passkey"} loadingText="Waiting for passkey…" className="self-start">
                <Fingerprint className="h-5 w-5" aria-hidden="true" /> Confirm with a passkey
              </Button>
            ) : (
              <a href="/wallet/keys/restore" className="text-sm font-medium text-accent-text hover:underline">
                Restore your wallet on this device
              </a>
            )}
          </div>
        )}
        {!sending && (
          <Button
            variant="ghost"
            className="self-start"
            onClick={() => {
              void api
                .delete(`/api/beryva/sends/${sendId}`)
                .catch(() => undefined)
                .finally(() =>
                  window.location.assign(
                    kind === "name" ? "/wallet/names" : kind === "creator" ? "/wallet/creator" : kind === "p2p" ? (s.p2p ? `/wallet/p2p/order/${s.p2p.orderId}` : "/wallet/p2p") : kind !== "transfer" ? "/wallet/swap" : s.naira ? "/wallet/naira/trade" : s.chat?.chatId ? `/chat/${s.chat.chatId}` : s.chat?.groupId ? `/groups/${s.chat.groupId}` : "/wallet"
                  )
                );
            }}
          >
            {after.cancel}
          </Button>
        )}
      </Card>
      <NeverAskForKeys />
    </div>
  );
}

/** Phase I-6: a swap as the key page reads it from the transaction. */
function SwapRows({ decoded, send, feeText }: { decoded: Decoded; send: SendView; feeText: string }) {
  const sw = send.swap;
  const inMeta = walletAsset(send.asset)!;
  const outAsset = sw?.to ?? (send.asset === "ETH" ? "USDC" : "ETH");
  const outMeta = walletAsset(outAsset)!;
  return (
    <ReviewList>
      <ReviewRow label="You swap" large>
        {formatAmount(decoded.amount, inMeta.decimals, 9)} <span className="text-base text-text-muted">{inMeta.symbol}</span>
      </ReviewRow>
      <ReviewRow label="You get at least">
        <span className="font-medium">
          {formatAmount(decoded.minOut ?? 0n, outMeta.decimals, 9)} {outMeta.symbol}
        </span>
        {sw && <span className="block text-xs text-text-muted">About {sw.quotedOutFormatted} {outMeta.symbol} at the reviewed price</span>}
      </ReviewRow>
      <ReviewRow label="Paid out to">
        <span className="flex flex-col gap-1">
          <span>Your BitKorra wallet</span>
          <code className="break-all font-mono text-sm">{decoded.recipient}</code>
        </span>
      </ReviewRow>
      <ReviewRow label="BitKorra Swap">
        <code className="break-all font-mono text-sm">{decoded.to}</code>
      </ReviewRow>
      <ReviewRow label="Network">{send.network}</ReviewRow>
      <ReviewRow label="Network fee">Up to {feeText}</ReviewRow>
      {decoded.deadline !== undefined && (
        <ReviewRow label="Runs until">{new Date(decoded.deadline * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}, then it can&apos;t run</ReviewRow>
      )}
    </ReviewList>
  );
}

/** Phase W-1: what each Beryl Names action can't undo. */
const NAME_WARNING: Record<NameIntent["action"], string> = {
  register: "Claiming locks a little test SOL as rent, which comes back if you release the name.",
  transfer_name: "Once transferred, only the new owner can give the name back. Its records are cleared.",
  update_records: "Anyone can read a name's records on the network.",
  set_primary: "Your primary name is public and shows on your profile when it's verified.",
  clear_primary: "Your profile stops showing a verified name until you set a primary name again.",
  release: "Once released, anyone can claim this name.",
};

const NAME_TITLE: Record<NameIntent["action"], string> = {
  register: "Claim",
  transfer_name: "Transfer",
  update_records: "Update records of",
  set_primary: "Set as primary name",
  clear_primary: "Stop using as primary name",
  release: "Release",
};

/** Phase W-1: a Beryl Names action as the key page reads it from the transaction. */
function NameRows({ intent, network, feeText }: { intent: NameIntent; network: string; feeText: string }) {
  const r = intent.records;
  return (
    <ReviewList>
      <ReviewRow label={NAME_TITLE[intent.action]} large>
        {fullName(intent.name)}
      </ReviewRow>
      {intent.action === "transfer_name" && (
        <ReviewRow label="New owner">
          <code className="break-all font-mono text-sm">{intent.newOwner}</code>
        </ReviewRow>
      )}
      {intent.action === "update_records" && r && (
        <>
          <ReviewRow label="Ethereum address">{r.evm ? <code className="break-all font-mono text-sm">{r.evm}</code> : "None"}</ReviewRow>
          <ReviewRow label="Solana address">{r.sol ? <code className="break-all font-mono text-sm">{r.sol}</code> : "The wallet that holds the name"}</ReviewRow>
          <ReviewRow label="Bitcoin address">{r.btc ? <code className="break-all font-mono text-sm">{r.btc}</code> : "None"}</ReviewRow>
          <ReviewRow label="Avatar link">{r.avatar ? <span className="break-all text-sm">{r.avatar}</span> : "None"}</ReviewRow>
        </>
      )}
      {intent.action === "release" && intent.withPrimary && <ReviewRow label="Also">Stops being your primary name</ReviewRow>}
      <ReviewRow label="From">
        <span className="flex flex-col gap-1">
          <span>Your BitKorra wallet</span>
          <code className="break-all font-mono text-sm">{intent.owner}</code>
        </span>
      </ReviewRow>
      <ReviewRow label="Network">{network}</ReviewRow>
      <ReviewRow label="Network fee">{feeText}</ReviewRow>
    </ReviewList>
  );
}
