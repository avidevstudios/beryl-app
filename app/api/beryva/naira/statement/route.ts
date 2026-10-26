import { NextRequest } from "next/server";
import { jsonError } from "@/server/lib/api-response";
import { keyRoute, nairaFailure } from "@/server/beryva/http";
import { downloadStatement } from "@/server/beryva/naira/statement.service";
import { nairaStatementQuerySchema } from "@/validators/beryva-naira";

/** Phase I-7: a statement for a date range, as a CSV or PDF download. Unlocked only. */
export async function GET(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = nairaStatementQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "Pick the dates and a format.", "bad_request");
  const result = await downloadStatement(route.actor, parsed.data);
  if (!result.ok) return nairaFailure(result);
  return new Response(typeof result.body === "string" ? result.body : new Blob([result.body as BlobPart], { type: result.contentType }), {
    status: 200,
    headers: {
      "Content-Type": result.contentType,
      "Content-Disposition": `attachment; filename="${result.filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
