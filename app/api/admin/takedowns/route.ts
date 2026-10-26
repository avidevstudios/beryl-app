import { admin } from "@/server/admin/route";
import { listTakedowns, logTakedown } from "@/server/admin/moderation.service";

export const dynamic = "force-dynamic";

export const GET = admin("takedowns.manage", "read", ({ actor }) => listTakedowns(actor));

export const POST = admin("takedowns.manage", "write", ({ actor, body }) =>
  logTakedown(actor, {
    kind: body.kind,
    name: body.name,
    email: body.email,
    organisation: body.organisation,
    contentUrl: body.contentUrl,
    description: body.description,
    receivedAt: body.receivedAt,
  })
);
