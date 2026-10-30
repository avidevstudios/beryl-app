import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { checksumAddress, shortenAddress } from "@/lib/beryva/address";
import { createSecurityNotification } from "@/server/services/notification.service";
import { emailProvider } from "@/server/services/email/email-provider";
import type { BeryvaRequestContext } from "@/server/beryva/request-context";

/**
 * Phase I-3: tell the person when a wallet is linked to or unlinked from
 * their account, in the app and by email, so a stolen session can't
 * quietly attach a wallet. A side effect: a failure is logged and never
 * undoes or fails the link or unlink itself.
 */
export async function sendWalletSecurityAlert(params: {
  userId: string | Types.ObjectId;
  action: "link" | "unlink";
  address: string;
  context: BeryvaRequestContext;
  at: Date;
}): Promise<void> {
  const short = shortenAddress(checksumAddress(params.address));
  await createSecurityNotification({
    userId: params.userId,
    type: params.action === "link" ? "beryva_wallet_linked" : "beryva_wallet_unlinked",
    detail: short,
  });

  try {
    await connectToDatabase();
    const user = await User.findById(params.userId).select("email name").lean();
    if (!user?.email) return;
    const email = walletAlertEmail({ ...params, name: user.name, address: checksumAddress(params.address) });
    await emailProvider.send({ to: user.email, ...email });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("[beryva] wallet alert email failed; the wallet change itself succeeded.", err instanceof Error ? err.message : err);
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function walletAlertEmail(p: { action: "link" | "unlink"; address: string; name?: string; context: BeryvaRequestContext; at: Date }) {
  const linked = p.action === "link";
  const subject = linked ? "A wallet was linked to your BitKorra account" : "A wallet was unlinked from your BitKorra account";
  const when = `${p.at.toUTCString()}`;
  const from = p.context.device ? `${p.context.device}` : "an unknown device";
  const whatHappened = linked
    ? `A wallet was linked to your BitKorra account: ${p.address} (Sepolia test network).`
    : `A wallet was unlinked from your BitKorra account: ${p.address} (Sepolia test network).`;
  const ifNotYou = linked
    ? "If this wasn't you, open BitKorra, unlink this wallet in Wallet, and log out your other devices in Settings, Devices."
    : "If this wasn't you, open BitKorra and log out your other devices in Settings, Devices.";
  const lines = [
    p.name ? `Hi ${p.name},` : "Hi,",
    "",
    whatHappened,
    `When: ${when}`,
    `From: ${from}`,
    "",
    ifNotYou,
    "",
    "BitKorra will never ask for your recovery phrase or private key, by email or anywhere else.",
  ];
  const text = lines.join("\n");
  const html = lines.map((l) => (l ? `<p>${escapeHtml(l)}</p>` : "")).join("");
  return { subject, text, html };
}
