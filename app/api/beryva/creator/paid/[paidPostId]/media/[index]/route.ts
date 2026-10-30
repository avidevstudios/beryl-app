import { NextRequest } from "next/server";
import { beryvaRoute, creatorFailure } from "@/server/beryva/http";
import { paidMediaFor } from "@/server/beryva/creator/access.service";

export const dynamic = "force-dynamic";

/**
 * Phase W-2: one file of a paid post, decrypted on the server for the
 * creator or a wallet with an on-chain access record. Never cached by
 * browsers or proxies; byte ranges so videos can be seeked.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ paidPostId: string; index: string }> }) {
  const route = await beryvaRoute(req);
  if (!route.ok) return route.response;
  const { paidPostId, index } = await ctx.params;
  const media = await paidMediaFor(route.userId, paidPostId, Number(index));
  if (!media.ok) return creatorFailure(media);
  const total = media.bytes.length;
  const headers: Record<string, string> = {
    "Content-Type": media.mime,
    "Cache-Control": "private, no-store",
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": "inline",
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, total - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), total - 1) : total - 1;
    if (start >= total || start > end) return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${total}` } });
    return new Response(new Uint8Array(media.bytes.subarray(start, end + 1)), {
      status: 206,
      headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${total}`, "Content-Length": String(end - start + 1) },
    });
  }
  return new Response(new Uint8Array(media.bytes), { status: 200, headers: { ...headers, "Content-Length": String(total) } });
}
