import { NextRequest } from "next/server";
import { adminFailure, adminRoute } from "@/server/admin/guard";
import { getEvidence } from "@/server/admin/disputes.service";

type Params = { params: Promise<{ disputeId: string; evidenceId: string }> };

export const dynamic = "force-dynamic";

/** Phase A-1: one evidence file, to admins only. Always a download, never rendered inline from Beryl's origin. */
export async function GET(req: NextRequest, props: Params) {
  const route = await adminRoute(req, "disputes.view", "read");
  if (!route.ok) return route.response;
  const { disputeId, evidenceId } = await props.params;
  const result = await getEvidence(route.actor, disputeId, evidenceId);
  if (!result.ok) return adminFailure(result);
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
