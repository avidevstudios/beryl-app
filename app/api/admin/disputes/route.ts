import { admin, searchParam } from "@/server/admin/route";
import { listDisputes, openDispute } from "@/server/admin/disputes.service";

export const dynamic = "force-dynamic";

export const GET = admin("disputes.view", "read", ({ actor, req }) => listDisputes(actor, { state: searchParam(req, "state"), mine: searchParam(req, "mine") === "1" }));

export const POST = admin("disputes.manage", "write", ({ actor, body }) =>
  openDispute(actor, { subject: body.subject, buyer: body.buyer, seller: body.seller, amount: body.amount, asset: body.asset, orderRef: body.orderRef, reason: body.reason })
);

