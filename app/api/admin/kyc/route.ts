import { admin } from "@/server/admin/route";
import { listKycQueue } from "@/server/admin/kyc.service";

export const dynamic = "force-dynamic";

export const GET = admin("kyc.review", "read", ({ actor }) => listKycQueue(actor));
