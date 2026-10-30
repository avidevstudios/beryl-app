"use client";

import { useEffect, useId, useState } from "react";
import { Check, Copy, ExternalLink, MoreHorizontal, Star } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Menu } from "@/components/ui/menu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { useUnlinkWallet, useUpdateWallet } from "@/hooks/beryva/use-beryva";
import { ApiError } from "@/lib/api-client";
import { EXPLORER_NAME } from "@/lib/beryva/chains";
import { WALLET_NICKNAME_MAX } from "@/lib/beryva/limits";
import type { LinkedWalletView, WalletBalancesView } from "@/types/beryva";

/**
 * Phase I-3: one linked wallet: nickname, main marker, short address with
 * copy (the full address is in the copy and the explorer link), balances,
 * and Rename, Make main and Unlink (with a confirm step).
 */
export function WalletCard({ wallet, balances, loadingBalances }: { wallet: LinkedWalletView; balances?: WalletBalancesView; loadingBalances: boolean }) {
  const titleId = useId();
  const [copied, setCopied] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const update = useUpdateWallet();
  const unlink = useUnlinkWallet();
  const { toast } = useToast();
  const name = wallet.nickname ?? (wallet.isMain ? "Main wallet" : "Wallet");

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(t);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(wallet.address);
      setCopied(true);
    } catch {
      toast({ title: "Couldn't copy the address", tone: "error" });
    }
  };

  return (
    <Card as="article" aria-labelledby={titleId} className="flex flex-col gap-3" data-testid={`wallet-${wallet.walletId}`}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 id={titleId} className="flex flex-wrap items-center gap-2 font-medium text-text">
            <span className="truncate">{name}</span>
            {wallet.isMain && (
              <Badge tone="accent" icon={<Star className="h-3.5 w-3.5" aria-hidden="true" />}>
                Main
              </Badge>
            )}
          </h3>
          <div className="mt-1 flex items-center gap-1">
            <code className="font-mono text-sm text-text-muted" title={wallet.address}>
              {wallet.shortAddress}
            </code>
            <IconButton
              size="sm"
              label={copied ? "Copied" : `Copy address ${wallet.address}`}
              icon={copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void copy()}
            />
            <span aria-live="polite" className="text-xs text-success">
              {copied ? "Copied" : ""}
            </span>
          </div>
        </div>
        <Menu
          label={`Options for ${name}`}
          entries={[
            // Phase I-5: send ETH or USDC from this wallet (it signs in the person's own wallet app).
            { label: "Send from this wallet", onSelect: () => window.location.assign(`/wallet/send?from=${wallet.walletId}`) },
            { label: "Rename", onSelect: () => setRenaming(true) },
            ...(wallet.isMain
              ? []
              : [
                  {
                    label: "Make main wallet",
                    onSelect: () =>
                      update.mutate(
                        { walletId: wallet.walletId, main: true },
                        { onError: (err) => toast({ title: err instanceof ApiError ? err.message : "Couldn't change the main wallet.", tone: "error" }) }
                      ),
                  },
                ]),
            { type: "separator" as const },
            { label: "Unlink wallet", tone: "danger" as const, onSelect: () => setUnlinking(true) },
          ]}
          trigger={(props) => <IconButton {...props} label={`Options for ${name}`} icon={<MoreHorizontal className="h-5 w-5" aria-hidden="true" />} />}
        />
      </div>

      <dl className="grid grid-cols-2 gap-2" aria-label={`Balances of ${name}`}>
        {loadingBalances && !balances ? (
          <>
            <BalanceSkeleton />
            <BalanceSkeleton />
          </>
        ) : balances && !balances.ok ? (
          <p role="alert" className="col-span-2 text-sm text-danger">
            {balances.error}
          </p>
        ) : (
          (balances?.balances ?? []).map((b) => (
            <div key={b.key} className="rounded-lg bg-surface-raised p-3">
              <dt className="text-xs text-text-muted">{b.name}</dt>
              <dd className="mt-0.5 font-medium tabular-nums text-text" title={`${b.amount} base units`}>
                {b.formatted} <span className="text-sm text-text-muted">{b.symbol}</span>
              </dd>
            </div>
          ))
        )}
      </dl>

      <a
        href={wallet.explorerUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-tap items-center gap-1.5 self-start text-sm font-medium text-accent-text hover:underline"
      >
        View on {EXPLORER_NAME} <ExternalLink className="h-4 w-4" aria-hidden="true" />
        <span className="sr-only">(opens in a new tab)</span>
      </a>

      {renaming && (
        <RenameDialog
          wallet={wallet}
          pending={update.isPending}
          onClose={() => setRenaming(false)}
          onSave={(nickname) =>
            update.mutate(
              { walletId: wallet.walletId, nickname },
              {
                onSuccess: () => setRenaming(false),
                onError: (err) => toast({ title: err instanceof ApiError ? err.message : "Couldn't rename the wallet.", tone: "error" }),
              }
            )
          }
        />
      )}
      {unlinking && (
        <ConfirmDialog
          title={`Unlink ${name}?`}
          description={`${wallet.address} will no longer be linked to your BitKorra account. Nothing in the wallet changes, and you can link it again later.`}
          confirmLabel="Unlink wallet"
          pendingLabel="Unlinking…"
          pending={unlink.isPending}
          error={unlink.error ? (unlink.error instanceof ApiError ? unlink.error.message : "Couldn't unlink the wallet. Try again.") : null}
          onClose={() => {
            unlink.reset();
            setUnlinking(false);
          }}
          onConfirm={() =>
            unlink.mutate(wallet.walletId, {
              onSuccess: () => {
                setUnlinking(false);
                toast({ title: "Wallet unlinked", tone: "success" });
              },
            })
          }
        />
      )}
    </Card>
  );
}

function BalanceSkeleton() {
  return (
    <div className="rounded-lg bg-surface-raised p-3" aria-hidden="true">
      <Skeleton className="h-3 w-16" />
      <Skeleton className="mt-2 h-4 w-20" />
    </div>
  );
}

function RenameDialog({
  wallet,
  pending,
  onClose,
  onSave,
}: {
  wallet: LinkedWalletView;
  pending: boolean;
  onClose: () => void;
  onSave: (nickname: string | null) => void;
}) {
  const id = useId();
  const [value, setValue] = useState(wallet.nickname ?? "");
  return (
    <Dialog title="Rename wallet" description={wallet.address} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(value.trim() || null);
        }}
      >
        <label htmlFor={id} className="text-sm font-medium text-text">
          Nickname
        </label>
        <Input id={id} value={value} onChange={(e) => setValue(e.target.value)} maxLength={WALLET_NICKNAME_MAX} autoFocus />
        <p className="text-xs text-text-muted">Leave it empty to remove the nickname.</p>
        <div className="flex gap-2">
          <Button type="submit" loading={pending} loadingText="Saving…">
            Save
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
