import { NextRequest } from "next/server";
import { beryvaRoute, p2pFailure } from "@/server/beryva/http";
import { getProof } from "@/server/beryva/p2p/orders.service";

type Params = { params: Promise<{ orderId: string; proofId: string }> };

export const dynamic = "force-dynamic";

/** Phase I-8: one proof file, to the order's two sides. Always a download, never rendered from Beryl's origin. */
export async function GET(req: NextRequest, ctx: Params) {
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  const { orderId, proofId } = await ctx.params;
  const result = await getProof(route.userId, orderId, proofId);
  if (!result.ok) return p2pFailure(result);
  return new Response(new Uint8Array(result.bytes), {
    headers: {
      "Content-Type": result.contentType,
      "Content-Disposition": `attachment; filename="${result.fileName.replace(/"/g, "")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
