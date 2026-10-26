import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { adminFailure, adminRoute } from "@/server/admin/guard";
import { addEvidence } from "@/server/admin/disputes.service";
import { EVIDENCE } from "@/lib/admin/config";

type Params = { params: Promise<{ disputeId: string }> };

/** Phase A-1: evidence on a case, uploaded to Beryl (multipart, one file of up to 2 MB). Kept in the database, served to admins only. */
export async function POST(req: NextRequest, props: Params) {
  const route = await adminRoute(req, "disputes.manage", "upload");
  if (!route.ok) return route.response;
  const length = Number(req.headers.get("content-length") ?? "0");
  if (length > EVIDENCE.maxBytes + 64 * 1024) return Errors.badRequest("Attach a file of up to 2 MB.");
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!form || !(file instanceof File)) return Errors.badRequest("Attach a file.");
  if (file.size > EVIDENCE.maxBytes) return Errors.badRequest("Attach a file of up to 2 MB.");
  const { disputeId } = await props.params;
  const result = await addEvidence(route.actor, disputeId, { fileName: file.name, bytes: Buffer.from(await file.arrayBuffer()), source: form.get("source") });
  if (!result.ok) return adminFailure(result);
  return jsonOk({ evidenceId: result.evidenceId });
}
