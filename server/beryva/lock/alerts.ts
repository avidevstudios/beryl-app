import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { WalletAuditLog, type WalletAuditAction } from "@/models/beryva/WalletAuditLog";
import { createSecurityNotification } from "@/server/services/notification.service";
import { emailProvider } from "@/server/services/email/email-provider";
import { SECURITY_EVENTS, type SecurityEvent } from "@/lib/beryva/security-events";
import type { BeryvaRequestContext } from "@/server/beryva/request-context";

/**
 * Phase I-4: every security event of the in-app wallet goes to the audit
 * log, and (when `alert` is given) to an in-app alert and an email. The
 * audit row is written first and its failure fails the action; the alert
 * is a side effect that's logged and never undoes it.
 */
export async function recordSecurityEvent(p: {
  userId: string | Types.ObjectId;
  action: WalletAuditAction;
  context: BeryvaRequestContext;
  deviceId?: string;
  detail?: string;
  alert?: SecurityEvent;
  at?: Date;
}): Promise<void> {
  await connectToDatabase();
  const at = p.at ?? new Date();
  const userId = typeof p.userId === "string" ? new Types.ObjectId(p.userId) : p.userId;
  await WalletAuditLog.create({
    userId,
    action: p.action,
    deviceId: p.deviceId,
    detail: p.detail?.slice(0, 120),
    sessionId: p.context.sessionId && Types.ObjectId.isValid(p.context.sessionId) ? new Types.ObjectId(p.context.sessionId) : undefined,
    device: p.context.device,
    ip: p.context.ip,
    at,
  });
  if (p.alert) await sendSecurityAlert(userId, p.alert, p.context, at);
}

async function sendSecurityAlert(userId: Types.ObjectId, event: SecurityEvent, context: BeryvaRequestContext, at: Date) {
  await createSecurityNotification({ userId, type: "beryva_security", detail: event });
  try {
    const user = await User.findById(userId).select("email name").lean();
    if (!user?.email) return;
    await emailProvider.send({ to: user.email, ...securityAlertEmail({ event, name: user.name, context, at }) });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("[beryva] security alert email failed; the action itself went through.", err instanceof Error ? err.message : err);
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function securityAlertEmail(p: { event: SecurityEvent; name?: string; context: BeryvaRequestContext; at: Date }) {
  const { subject, text } = SECURITY_EVENTS[p.event];
  const lines = [
    p.name ? `Hi ${p.name},` : "Hi,",
    "",
    text,
    `When: ${p.at.toUTCString()}`,
    `From: ${p.context.device || "an unknown device"}`,
    "",
    "BitKorra runs on test networks only. BitKorra can never recover a lost recovery phrase, and will never ask for it, by email or anywhere else.",
  ];
  return {
    subject,
    text: lines.join("\n"),
    html: lines.map((l) => (l ? `<p>${escapeHtml(l)}</p>` : "")).join(""),
  };
}
