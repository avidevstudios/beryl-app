"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { AtSign, Check, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { Tabs } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { PersonLine } from "@/components/beryva/send/parts";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { newIdempotencyKey, useChatMembers, useCreateDraft, useInviteToBeryva, useNameRecipient, useRecipientLookup, useSendLimits } from "@/hooks/beryva/use-send";
import { fullName, nameFromRecipient } from "@/lib/beryva/names/rules";
import { ApiError } from "@/lib/api-client";
import { checkRecipientAddress, guessAddressNetwork, parseUsername } from "@/lib/beryva/recipient-address";
import { parseAssetAmount } from "@/lib/beryva/units";
import { WALLET_ASSETS, WALLET_NETWORKS, walletAsset } from "@/lib/beryva/networks";
import { BTC_SPEEDS, type BtcSpeed } from "@/lib/beryva/send-config";
import { cn } from "@/lib/utils";
import type { ChatPaymentMember, LinkedWalletView, PersonView, SendView, WalletAssetKeyView, WalletAssetView } from "@/types/beryva";

/**
 * Phase I-5: the send form. Checks as people type (address rules per
 * network, @username lookups, amount format), then asks the server for
 * the review, which checks everything again: balance, fee, limits.
 */
export interface SendFormValues {
  asset: WalletAssetKeyView;
  from: string;
  recipient: string;
  memberId: string | null;
  amount: string;
  max: boolean;
  speed: BtcSpeed;
}

const EVM_ONLY: WalletAssetKeyView[] = ["ETH", "USDC"];
type FieldErrors = { recipient?: string; amount?: string; form?: string };

const RECIPIENT_CODES = new Set(["invalid_address", "self_send", "recipient_not_found", "recipient_no_wallet", "not_in_chat", "cannot_message"]);
const AMOUNT_CODES = new Set(["insufficient", "needs_gas", "rent_recipient", "rent_sender", "too_small", "limit_per_send", "limit_daily", "bad_input"]);

export function SendForm({
  initial,
  defaults,
  chat,
  hasWallet,
  assets,
  linkedWallets,
  onReviewed,
}: {
  initial: SendFormValues | null;
  defaults: { asset: WalletAssetKeyView; toUserId: string | null; fromWalletId: string | null };
  chat: { chatId?: string; groupId?: string } | null;
  hasWallet: boolean;
  assets: WalletAssetView[];
  linkedWallets: LinkedWalletView[];
  onReviewed: (send: SendView, values: SendFormValues) => void;
}) {
  const id = useId();
  const [v, setV] = useState<SendFormValues>(
    () =>
      initial ?? {
        asset: defaults.asset,
        from: defaults.fromWalletId && linkedWallets.some((w) => w.walletId === defaults.fromWalletId) ? defaults.fromWalletId : hasWallet ? "beryva" : (linkedWallets[0]?.walletId ?? "beryva"),
        recipient: "",
        memberId: defaults.toUserId,
        amount: "",
        max: false,
        speed: "normal",
      }
  );
  // A new key for every new review: an edit after "Back" is a different send.
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [noWallet, setNoWallet] = useState<PersonView | null>(null);
  const create = useCreateDraft();
  const limits = useSendLimits();
  const members = useChatMembers(chat);
  const invite = useInviteToBeryva();
  const { toast } = useToast();

  const set = (patch: Partial<SendFormValues>) => {
    setV((cur) => ({ ...cur, ...patch }));
    setErrors({});
    setNoWallet(null);
  };

  const meta = walletAsset(v.asset)!;
  const network = WALLET_NETWORKS[meta.network];
  const fromLinked = v.from !== "beryva";
  const availableAssets = fromLinked ? EVM_ONLY : WALLET_ASSETS.map((a) => a.key);
  const balance = fromLinked ? null : assets.find((a) => a.key === v.asset);
  const limit = limits.data?.limits?.find((l) => l.asset === v.asset);

  // Chat: the person (1:1) or the picked member (group).
  const memberList = members.data?.members ?? [];
  useEffect(() => {
    if (chat?.chatId && memberList.length === 1 && v.memberId !== memberList[0]!.userId) set({ memberId: memberList[0]!.userId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat?.chatId, memberList.length]);
  const member = memberList.find((m) => m.userId === v.memberId) ?? null;

  // A @username: look it up (debounced). An address: check it here first.
  // Phase W-1: or a name.beryl, resolved on Solana devnet for this asset's network.
  const beryName = chat ? null : nameFromRecipient(v.recipient);
  const username = chat || beryName ? null : parseUsername(v.recipient);
  const debouncedUsername = useDebouncedValue(username, 400);
  const lookup = useRecipientLookup(debouncedUsername, v.asset);
  const debouncedName = useDebouncedValue(beryName, 400);
  const nameLookup = useNameRecipient(debouncedName, v.asset);
  const addressCheck = !chat && !username && !beryName && v.recipient.trim() ? checkRecipientAddress(v.asset, v.recipient) : null;
  const found = Boolean((username && lookup.data?.recipient && !lookup.data.noWallet) || (beryName && nameLookup.data));
  const otherNetwork = addressCheck && !addressCheck.ok && (addressCheck.reason === "other_network" || addressCheck.reason === "mainnet") ? addressCheck.message : null;

  const amountCheck = v.max || !v.amount.trim() ? null : parseAssetAmount(v.amount, meta.decimals);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: FieldErrors = {};
    if (chat) {
      if (!member) next.recipient = "Pick who to send to.";
      else if (!member.hasWallet) {
        setNoWallet(member);
        return;
      }
    } else if (!v.recipient.trim()) next.recipient = "Enter an address or a @username.";
    else if (!username && !beryName && addressCheck && !addressCheck.ok) next.recipient = addressCheck.message;
    if (!v.max) {
      if (!v.amount.trim()) next.amount = "Enter an amount, or use Max.";
      else if (amountCheck && !amountCheck.ok) next.amount = amountCheck.message;
    }
    if (next.recipient || next.amount) {
      setErrors(next);
      return;
    }
    try {
      const res = await create.mutateAsync({
        idempotencyKey,
        asset: v.asset,
        ...(fromLinked ? { linkedWalletId: v.from } : {}),
        to: chat
          ? { kind: "user", userId: member!.userId }
          : beryName
            ? { kind: "name", value: fullName(beryName) }
            : username
              ? { kind: "username", value: username }
              : { kind: "address", value: v.recipient.trim() },
        amount: v.max ? "max" : v.amount.trim(),
        ...(v.asset === "BTC" ? { btcSpeed: v.speed } : {}),
        ...(chat ? { chat } : {}),
      });
      onReviewed(res.send, v);
    } catch (err) {
      if (!(err instanceof ApiError)) {
        setErrors({ form: "Couldn't reach BitKorra. Check your connection and try again." });
        return;
      }
      if (err.code === "recipient_no_wallet") {
        const r = err.details?.recipient as PersonView | undefined;
        if (r) setNoWallet(r);
        setErrors({ recipient: err.message });
        return;
      }
      if (err.code && RECIPIENT_CODES.has(err.code)) setErrors({ recipient: err.message });
      else if (err.code && AMOUNT_CODES.has(err.code)) setErrors({ amount: err.message });
      else setErrors({ form: err.message });
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-5" noValidate>
      {linkedWallets.length > 0 && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-[13px] text-text-2">From</legend>
          <div className="flex flex-col gap-2">
            {hasWallet && <FromOption id={`${id}-from-beryva`} checked={v.from === "beryva"} onSelect={() => set({ from: "beryva" })} title="BitKorra wallet" detail="Confirm with your BitKorra PIN or passkey" />}
            {linkedWallets.map((w) => (
              <FromOption
                key={w.walletId}
                id={`${id}-from-${w.walletId}`}
                checked={v.from === w.walletId}
                onSelect={() => set({ from: w.walletId, asset: EVM_ONLY.includes(v.asset) ? v.asset : "ETH" })}
                title={w.nickname ?? "Linked wallet"}
                detail={`${w.shortAddress} · ETH and USDC, confirmed in that wallet`}
              />
            ))}
          </div>
        </fieldset>
      )}

      <div className="flex flex-col gap-1.5">
        <span id={`${id}-asset`} className="text-[13px] text-text-2">
          What to send
        </span>
        <Tabs
          label="What to send"
          tone="accent"
          items={availableAssets.map((k) => ({ value: k, label: k }))}
          value={v.asset}
          onChange={(asset) => set({ asset, amount: v.max ? "" : v.amount })}
        />
        <p className="text-xs text-text-muted">
          {meta.name} on {network.name}
          {balance?.ok && balance.formatted ? `. You have ${balance.formatted} ${meta.symbol}.` : "."}
        </p>
      </div>

      {chat ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-[13px] text-text-2">{chat.groupId ? "Who to send to" : "To"}</legend>
          {members.isLoading ? (
            <Skeleton className="h-14 w-full" />
          ) : memberList.length === 0 ? (
            <p className="text-sm text-text-muted">There&apos;s no one in this chat you can send to.</p>
          ) : (
            <MemberPicker members={memberList} value={v.memberId} onChange={(memberId) => set({ memberId })} single={Boolean(chat.chatId)} />
          )}
          {errors.recipient && (
            <p role="alert" className="text-sm text-danger">
              {errors.recipient}
            </p>
          )}
        </fieldset>
      ) : (
        <Field
          label="To"
          hint={otherNetwork ? undefined : `A ${network.name.replace(" (test network)", "")} address, a @username or a ${fullName("name")}.`}
          error={
            errors.recipient ??
            otherNetwork ??
            (username && lookup.error instanceof ApiError ? lookup.error.message : null) ??
            (beryName && nameLookup.error instanceof ApiError ? nameLookup.error.message : null)
          }
        >
          {(p) => (
            <div className="flex flex-col gap-2">
              {/* Phase UI: the Send design's "Found" pill inside the box once a @username or name resolves. */}
              <div className="relative">
                <Input
                  {...p}
                  mono={!username && !beryName}
                  value={v.recipient}
                  onChange={(e) => set({ recipient: e.target.value })}
                  placeholder={v.asset === "BTC" ? "tb1q… or @username" : v.asset === "SOL" ? "Address or @username" : "0x… or @username"}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  className={cn("h-[54px]", found && "pr-24")}
                />
                {found && (
                  <span className="pointer-events-none absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1 rounded-[12px] bg-accent/12 px-2.5 py-1.5 text-xs font-semibold text-accent">
                    <Check className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" /> Found
                  </span>
                )}
              </div>
              {username && lookup.data?.recipient && (
                <div className="rounded-[18px] border border-border bg-surface p-3">
                  <PersonLine person={lookup.data.recipient} />
                  {lookup.data.noWallet && <p className="mt-2 text-sm text-text">@{lookup.data.recipient.username} hasn&apos;t set up a BitKorra wallet yet.</p>}
                </div>
              )}
              {username && lookup.isFetching && <p className="text-xs text-text-muted">Looking up @{username}…</p>}
              {beryName && nameLookup.data && (
                <div className="rounded-[18px] border border-border bg-surface p-3 text-sm">
                  <p className="font-medium text-text">{fullName(beryName)}</p>
                  <code className="break-all font-mono text-xs text-text">{nameLookup.data.address}</code>
                </div>
              )}
              {beryName && nameLookup.isFetching && <p className="text-xs text-text-muted">Looking up {fullName(beryName)}…</p>}
              {!username && !beryName && v.recipient.trim() && guessAddressNetwork(v.recipient) === null && v.recipient.trim().length > 20 && !errors.recipient && (
                <p className="text-xs text-text-muted">That doesn&apos;t look like an address yet.</p>
              )}
            </div>
          )}
        </Field>
      )}

      {noWallet && (
        <Notice title={`${noWallet.name} hasn't set up a BitKorra wallet yet`}>
          {chat ? (
            <div className="mt-2 flex flex-col items-start gap-2">
              <span>Send them a message in this chat inviting them to create one. You can send once they have.</span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={invite.isPending}
                loadingText="Sending invite…"
                onClick={() =>
                  invite.mutate(chat, {
                    onSuccess: () => toast({ title: "Invite sent", description: `${noWallet.name} got a message about BitKorra.`, tone: "success" }),
                    onError: (err) => toast({ title: err instanceof ApiError ? err.message : "Couldn't send the invite. Try again.", tone: "error" }),
                  })
                }
              >
                <UserPlus className="h-4 w-4" aria-hidden="true" /> Invite them
              </Button>
            </div>
          ) : (
            "Ask them to open the Wallet tab and create one, or send to an address instead."
          )}
        </Notice>
      )}

      <Field
        label={`Amount (${meta.symbol})`}
        hint={
          limit
            ? `Up to ${limit.perSend} ${meta.symbol} per send and ${limit.daily} ${meta.symbol} a day. ${limit.leftToday} ${meta.symbol} left today.`
            : undefined
        }
        error={errors.amount}
      >
        {(p) => (
          // Phase UI: the Send design's amount box: big figure, the coin, then Max inside it.
          <div className="flex h-[72px] items-center gap-2.5 rounded-[18px] border border-line/[0.16] bg-surface pl-[18px] pr-2.5 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/30">
            <Input
              {...p}
              inputMode="decimal"
              value={v.max ? "" : v.amount}
              placeholder={v.max ? "Everything, minus the fee" : "0.00"}
              onChange={(e) => set({ amount: e.target.value.replace(/,/g, "."), max: false })}
              className={cn(
                "h-full min-w-0 flex-1 rounded-none border-0 bg-transparent px-0 font-bold tabular-nums focus:ring-0 focus-visible:ring-0",
                v.max ? "text-[15px]" : "text-[28px]"
              )}
              autoComplete="off"
            />
            <span className="text-[15px] font-semibold text-text-2">{meta.symbol}</span>
            <button
              type="button"
              aria-pressed={v.max}
              onClick={() => set({ max: !v.max, amount: "" })}
              className={cn(
                "tap-target h-9 rounded-full px-3.5 text-[13px] font-bold",
                v.max ? "bg-accent text-on-accent" : "bg-accent/14 text-accent hover:bg-accent/20"
              )}
            >
              Max
            </button>
          </div>
        )}
      </Field>

      {v.asset === "BTC" && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] text-text-2">Network fee</span>
          <Tabs
            label="Bitcoin network fee"
            items={(Object.keys(BTC_SPEEDS) as BtcSpeed[]).map((s) => ({ value: s, label: BTC_SPEEDS[s].label }))}
            value={v.speed}
            onChange={(speed) => set({ speed })}
          />
          <p className="text-xs text-text-muted">
            {BTC_SPEEDS[v.speed].label}: usually confirmed {BTC_SPEEDS[v.speed].time}. Faster costs more.
          </p>
        </div>
      )}

      {/* Phase UI: the Send design's network card. The fee is worked out by the server for the review. */}
      <dl className="rounded-[18px] border border-border-row bg-surface/60 px-4 py-1 text-[13px]">
        <div className="flex justify-between gap-3 border-b border-border-row py-3">
          <dt className="text-text-muted">Network</dt>
          <dd className="text-right text-text">{network.name.replace(" (test network)", "")}</dd>
        </div>
        <div className="flex justify-between gap-3 py-3">
          <dt className="text-text-muted">Network fee</dt>
          <dd className="text-right text-text">{v.asset === "USDC" ? "Paid in Sepolia ETH, shown on review" : "Shown on review"}</dd>
        </div>
      </dl>

      {v.asset === "USDC" && <p className="text-sm text-text-muted">Sending USDC costs a small network fee in Sepolia ETH, so keep some test ETH too.</p>}

      {errors.form && (
        <p role="alert" className="text-sm text-danger">
          {errors.form}
        </p>
      )}

      <div className="flex flex-col">
        <Button type="submit" size="lg" loading={create.isPending} loadingText="Checking…" className="h-[54px] w-full text-base">
          Review send
        </Button>
        <p className="mt-2.5 text-center text-xs text-text-muted">Sends on a public chain can&apos;t be reversed.</p>
      </div>
    </form>
  );
}

function FromOption({ id, checked, onSelect, title, detail }: { id: string; checked: boolean; onSelect: () => void; title: string; detail: string }) {
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex min-h-[56px] cursor-pointer items-center gap-3 rounded-[18px] border px-4 py-2",
        checked ? "border-accent bg-accent/8" : "border-border bg-surface hover:bg-surface-raised"
      )}
    >
      <input id={id} type="radio" name="send-from" checked={checked} onChange={onSelect} className="h-4 w-4 accent-accent" />
      <span className="flex min-w-0 flex-col">
        <span className="text-sm font-medium text-text">{title}</span>
        <span className="truncate text-xs text-text-muted">{detail}</span>
      </span>
    </label>
  );
}

function MemberPicker({ members, value, onChange, single }: { members: ChatPaymentMember[]; value: string | null; onChange: (id: string) => void; single: boolean }) {
  const name = useId();
  return (
    <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto">
      {members.map((m) => {
        const checked = m.userId === value;
        return (
          <li key={m.userId}>
            <label
              className={cn(
                "flex min-h-[56px] cursor-pointer items-center gap-3 rounded-[18px] border px-4 py-2",
                checked ? "border-accent bg-accent/8" : "border-border bg-surface hover:bg-surface-raised"
              )}
            >
              {!single && <input type="radio" name={name} checked={checked} onChange={() => onChange(m.userId)} className="h-4 w-4 accent-accent" />}
              <PersonLine person={m} />
              <span className="flex-1" />
              {!m.hasWallet && (
                <span className="flex items-center gap-1 text-xs text-text-muted">
                  <AtSign className="h-3.5 w-3.5" aria-hidden="true" /> No BitKorra wallet yet
                </span>
              )}
            </label>
          </li>
        );
      })}
    </ul>
  );
}
