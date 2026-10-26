import { createHash } from "node:crypto";
import type { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { NairaWebhookEvent } from "@/models/beryva/naira/NairaWebhookEvent";
import { NairaOperation } from "@/models/beryva/naira/NairaOperation";
import { creditDeposit } from "@/server/beryva/naira/account.service";
import { refreshPayout, settlePayout } from "@/server/beryva/naira/transfer.service";
import type { AccountsProvider } from "@/server/beryva/naira/providers/types";

/**
 * Phase I-7: a provider's webhook, in order:
 *
 * 1. The raw body is stored before anything else (NairaWebhookEvent),
 *    with whether its signature verified. A delivery with a bad signature
 *    is kept for review and never processed.
 * 2. Each event has a key (the provider's transaction reference, or the
 *    payout reference and event), unique per provider: a repeat or replay
 *    lands on the same row and isn't processed again.
 * 3. The first delivery claims it and processes it: a deposit is asked of
 *    the provider again and credited (once, by its own idempotency key); a
 *    payout event makes Beryva ask for the payout's status and settle it.
 *
 * Processing that fails leaves the row unprocessed; the provider retries,
 * and reconciliation catches anything left over.
 */
export interface IngestResult {
  status: number;
  result: string;
}

const STALE_CLAIM_MS = 2 * 60_000;

export async function ingestWebhook(provider: AccountsProvider, rawBody: string, headers: Headers): Promise<IngestResult> {
  await connectToDatabase();
  const signatureValid = provider.verifyWebhook(rawBody, headers);
  const event = signatureValid ? provider.parseWebhook(rawBody) : null;
  const eventKey = event?.key ?? `${signatureValid ? "unparsed" : "bad_signature"}:${createHash("sha256").update(rawBody).digest("hex")}`;
  const now = new Date();

  const row = await NairaWebhookEvent.findOneAndUpdate(
    { provider: provider.info.name, eventKey },
    {
      $setOnInsert: { provider: provider.info.name, eventKey, eventType: event?.eventType ?? "unknown", rawBody: rawBody.slice(0, 64 * 1024), signatureValid, receivedAt: now },
      $inc: { deliveries: 1 },
    },
    { upsert: true, new: true }
  );
  if (!signatureValid) return { status: 401, result: "bad_signature" };
  if (!event) {
    await NairaWebhookEvent.updateOne({ _id: row._id }, { $set: { processedAt: now, result: "ignored" } });
    return { status: 200, result: "ignored" };
  }
  if (row.processedAt) return { status: 200, result: "duplicate" };

  const claimed = await NairaWebhookEvent.findOneAndUpdate(
    { _id: row._id, processedAt: null, $or: [{ processingAt: null }, { processingAt: { $lte: new Date(now.getTime() - STALE_CLAIM_MS) } }] },
    { $set: { processingAt: now } },
    { new: true }
  );
  if (!claimed) return { status: 200, result: "duplicate" };
  return processClaimed(provider, row._id, event);
}

type ParsedEvent = NonNullable<ReturnType<AccountsProvider["parseWebhook"]>>;

async function processClaimed(provider: AccountsProvider, rowId: Types.ObjectId, event: ParsedEvent): Promise<IngestResult> {
  try {
    let result = "ignored";
    if (event.type === "deposit") result = await creditDeposit(provider, event.deposit, { verify: true });
    else if (event.type === "payout") {
      const op = await NairaOperation.findOne({ kind: "payout", provider: provider.info.name, providerRef: event.reference });
      if (!op) result = "unknown_payout";
      else {
        // The event says what happened; Beryva still asks the provider before settling (unless it's the simulator, which has no separate record).
        const settled = provider.info.mode === "simulated" ? await settlePayout(op, event.status) : await refreshPayout(op, { force: true });
        result = settled.status;
      }
    }
    await NairaWebhookEvent.updateOne({ _id: rowId }, { $set: { processedAt: new Date(), result, error: null } });
    return { status: 200, result };
  } catch (err) {
    await NairaWebhookEvent.updateOne({ _id: rowId }, { $set: { processingAt: null, result: "error", error: (err instanceof Error ? err.message : String(err)).slice(0, 300) } });
    // A 5xx makes the provider try again.
    return { status: 500, result: "error" };
  }
}

/**
 * Phase A-1: an admin replays a stored event that never finished (its
 * processing failed, or it's stuck). Only events whose signature verified
 * when they arrived, from the provider now in use, and not yet processed:
 * the same claim and the ledger's idempotency keys mean a replay can never
 * move money twice.
 */
export async function replayWebhookEvent(provider: AccountsProvider, eventId: Types.ObjectId): Promise<IngestResult | { status: 409; result: "not_replayable" }> {
  await connectToDatabase();
  const row = await NairaWebhookEvent.findById(eventId);
  if (!row || !row.signatureValid || row.processedAt || row.provider !== provider.info.name) return { status: 409, result: "not_replayable" };
  const event = provider.parseWebhook(row.rawBody);
  if (!event) return { status: 409, result: "not_replayable" };
  const now = new Date();
  const claimed = await NairaWebhookEvent.findOneAndUpdate(
    { _id: row._id, processedAt: null, $or: [{ processingAt: null }, { processingAt: { $lte: new Date(now.getTime() - STALE_CLAIM_MS) } }] },
    { $set: { processingAt: now } },
    { new: true }
  );
  if (!claimed) return { status: 409, result: "not_replayable" };
  return processClaimed(provider, row._id, event);
}
