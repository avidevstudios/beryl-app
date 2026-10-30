import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, keyRoute, p2pFailure } from "@/server/beryva/http";
import { addProof, listProof } from "@/server/beryva/p2p/orders.service";
import { EVIDENCE } from "@/lib/admin/config";

type Params = { params: Promise<{ orderId: string }> };

export const dynamic = "force-dynamic";

/** Phase I-8: proof of payment on an order, listed to its two sides only. */
export async function GET(req: NextRequest, ctx: Params) {
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  const { orderId } = await ctx.params;
  const result = await listProof(route.userId, orderId);
  if (!result.ok) return p2pFailure(result);
  return jsonOk({ items: result.items });
}

/** One file of up to 2 MB (multipart). Kept in the database, never public. */
export async function POST(req: NextRequest, ctx: Params) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  if (Number(req.headers.get("content-length") ?? "0") > EVIDENCE.maxBytes + 64 * 1024) return Errors.badRequest("Attach a file of up to 2 MB.");
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!form || !(file instanceof File)) return Errors.badRequest("Attach a file.");
  if (file.size > EVIDENCE.maxBytes) return Errors.badRequest("Attach a file of up to 2 MB.");
  const { orderId } = await ctx.params;
  const result = await addProof(route.actor, orderId, { fileName: file.name, bytes: Buffer.from(await file.arrayBuffer()) });
  if (!result.ok) return p2pFailure(result);
  return jsonOk({ proofId: result.proofId }, 201);
}
