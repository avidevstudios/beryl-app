import { jsonOk } from "@/server/lib/api-response";
import { APP_BRAND } from "@/lib/brand";

export const dynamic = "force-dynamic";

/** Phase S-1: liveness for uptime checks. No database, nothing about the setup. */
export function GET() {
  const res = jsonOk({ ok: true, app: APP_BRAND, time: new Date().toISOString() });
  res.headers.set("Cache-Control", "no-store");
  return res;
}
