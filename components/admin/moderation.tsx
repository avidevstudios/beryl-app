"use client";

import { useState, type FormEvent } from "react";
import { berylHref } from "@/lib/brand";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, inputClassName } from "@/components/ui/input";
import { Tabs } from "@/components/ui/tabs";
import { PageHeader, Person, QueryState, ReasonDialog, StatusWord, When } from "@/components/admin/parts";
import { useAdminAction, useAdminQuery } from "@/hooks/admin/use-admin";
import { errorText } from "@/lib/admin/api";
import type { ContentPreview, QueueItem, TakedownView } from "@/server/admin/moderation.service";
import { cn } from "@/lib/utils";

/**
 * Phase A-1: one queue for reported Channels posts and Community posts
 * (the ones community moderators sent to Beryl come first), and the
 * takedown requests. Reporters are never shown. Acting on the poster
 * (warn, suspend, ban) is on their page.
 */
export function AdminModeration() {
  const params = useSearchParams();
  const router = useRouter();
  const tab = params.get("tab") === "takedowns" ? "takedowns" : "reports";
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Moderation" description="Reported posts across Channels and Communities, and legal or copyright takedown requests." />
      <Tabs
        label="Moderation"
        value={tab}
        onChange={(v) => router.replace(v === "takedowns" ? "/admin/moderation?tab=takedowns" : "/admin/moderation")}
        items={[
          { value: "reports", label: "Reports" },
          { value: "takedowns", label: "Takedowns" },
        ]}
      />
      {tab === "reports" ? <Reports /> : <Takedowns />}
    </div>
  );
}

export function Preview({ c }: { c: ContentPreview }) {
  if (!c.exists) return <p className="text-sm text-text-muted">This post was already removed or deleted.</p>;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-text-muted">
        {c.targetType === "video" ? "Channels post" : `Community post in ${c.community?.name ?? "a community"}`} by <Person person={c.author} />
        {c.createdAt && (
          <>
            , <When at={c.createdAt} />
          </>
        )}
      </p>
      {c.text && <p className="whitespace-pre-wrap text-sm text-text">{c.text}</p>}
      {c.photos.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {c.photos.slice(0, 4).map((src) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={src} src={src} alt="Reported photo" className="h-32 w-32 rounded object-cover" loading="lazy" referrerPolicy="no-referrer" />
          ))}
        </div>
      )}
      {c.video && <video src={c.video} controls preload="metadata" className="max-h-72 w-full max-w-sm rounded bg-black" aria-label="Reported video" />}
      {c.href && (
        <a href={berylHref(c.href)} target="_blank" rel="noreferrer noopener" className="text-sm text-accent-text hover:underline">
          Open in Beryl
        </a>
      )}
    </div>
  );
}

function Reports() {
  const q = useAdminQuery<{ items: QueueItem[] }>("/api/admin/moderation");
  const act = useAdminAction<{ targetType: string; targetId: string; action: "remove" | "keep"; reason: string }>("/api/admin/moderation");
  const [acting, setActing] = useState<{ item: QueueItem; action: "remove" | "keep" } | null>(null);
  return (
    <>
      <QueryState isLoading={q.isLoading} error={q.error} empty={(q.data?.items.length ?? 0) === 0} emptyTitle="No open reports" emptyText="Reported posts show up here.">
        <ul className="flex flex-col gap-3">
          {q.data?.items.map((item) => (
            <li key={`${item.content.targetType}-${item.content.targetId}`}>
              <Card className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {item.escalated && <StatusWord status="requested" label="Sent on by the community" />}
                  <span className="font-medium text-text">
                    {item.reports} {item.reports === 1 ? "report" : "reports"}: {item.reasons.map((r) => `${r.reason.replace(/_/g, " ")}${r.count > 1 ? ` (${r.count})` : ""}`).join(", ")}
                  </span>
                  <span className="text-text-muted">
                    first <When at={item.firstReportedAt} />
                  </span>
                </div>
                {item.details.length > 0 && (
                  <ul className="flex flex-col gap-1 text-sm text-text-muted">
                    {item.details.map((d, i) => (
                      <li key={i}>&ldquo;{d}&rdquo;</li>
                    ))}
                  </ul>
                )}
                <Preview c={item.content} />
                <div className="flex flex-wrap gap-2">
                  {item.content.exists && (
                    <Button size="sm" variant="destructive" onClick={() => setActing({ item, action: "remove" })}>
                      Remove post
                    </Button>
                  )}
                  <Button size="sm" variant="secondary" onClick={() => setActing({ item, action: "keep" })}>
                    Keep post
                  </Button>
                  {item.content.author && (
                    <a href={`/admin/users/${item.content.author.userId}`} className="self-center text-sm text-accent-text hover:underline">
                      Warn, suspend or ban the poster
                    </a>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      </QueryState>
      {acting && (
        <ReasonDialog
          title={acting.action === "remove" ? "Remove this post?" : "Keep this post?"}
          description={acting.action === "remove" ? "It's removed for everyone and its reports are closed. The poster gets a notice." : "Its reports are closed. Nobody is told."}
          confirmLabel={acting.action === "remove" ? "Remove post" : "Keep post"}
          destructive={acting.action === "remove"}
          onClose={() => setActing(null)}
          onConfirm={(reason) => act.mutateAsync({ targetType: acting.item.content.targetType, targetId: acting.item.content.targetId, action: acting.action, reason })}
        />
      )}
    </>
  );
}

function Takedowns() {
  const q = useAdminQuery<{ items: TakedownView[] }>("/api/admin/takedowns");
  const decide = useAdminAction<{ id: string; action: "remove" | "reject"; reason: string }>((b) => `/api/admin/takedowns/${b.id}`);
  const [acting, setActing] = useState<{ t: TakedownView; action: "remove" | "reject" } | null>(null);
  const [logging, setLogging] = useState(false);
  return (
    <>
      <div>
        <Button onClick={() => setLogging((v) => !v)} variant={logging ? "secondary" : "primary"}>
          {logging ? "Close the form" : "Log a takedown request"}
        </Button>
      </div>
      {logging && <TakedownForm onDone={() => setLogging(false)} />}
      <QueryState isLoading={q.isLoading} error={q.error} empty={(q.data?.items.length ?? 0) === 0} emptyTitle="No takedown requests" emptyText="Log a request when one arrives by email or post.">
        <ul className="flex flex-col gap-3">
          {q.data?.items.map((t) => (
            <li key={t.takedownId}>
              <Card className="flex flex-col gap-2 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusWord status={t.status} />
                  <span className="font-medium text-text">
                    {t.ref}: {t.kind === "copyright" ? "Copyright (DMCA)" : t.kind === "legal" ? "Legal" : "Other"}
                  </span>
                  <span className="text-text-muted">
                    received <When at={t.receivedAt} />
                  </span>
                </div>
                <p className="text-text">
                  From {t.requester.name}
                  {t.requester.organisation ? ` (${t.requester.organisation})` : ""}, {t.requester.email}
                </p>
                <p className="whitespace-pre-wrap text-text">{t.description}</p>
                {t.content ? <Preview c={t.content} /> : <p className="text-text-muted">{t.contentUrl}</p>}
                {t.decision && (
                  <p className="text-text-muted">
                    Decided by {t.decidedBy?.name ?? "an admin"}, <When at={t.decidedAt} />: &ldquo;{t.decision}&rdquo;
                  </p>
                )}
                {t.status === "open" && (
                  <div className="flex gap-2">
                    <Button size="sm" variant="destructive" onClick={() => setActing({ t, action: "remove" })}>
                      Remove the content
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setActing({ t, action: "reject" })}>
                      Reject the request
                    </Button>
                  </div>
                )}
              </Card>
            </li>
          ))}
        </ul>
      </QueryState>
      {acting && (
        <ReasonDialog
          title={acting.action === "remove" ? `Remove the content for ${acting.t.ref}?` : `Reject ${acting.t.ref}?`}
          description={acting.action === "remove" ? "The post is removed for everyone and the poster gets a notice. Reply to the requester yourself." : "Nothing is removed. Reply to the requester yourself with the reason."}
          confirmLabel={acting.action === "remove" ? "Remove content" : "Reject request"}
          destructive={acting.action === "remove"}
          onClose={() => setActing(null)}
          onConfirm={(reason) => decide.mutateAsync({ id: acting.t.takedownId, action: acting.action, reason })}
        />
      )}
    </>
  );
}

function TakedownForm({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ kind: "copyright", name: "", email: "", organisation: "", contentUrl: "", description: "", receivedAt: new Date().toISOString().slice(0, 10) });
  const [error, setError] = useState<string | null>(null);
  const log = useAdminAction<typeof f>("/api/admin/takedowns");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    log.mutate(f, { onSuccess: onDone, onError: (err) => setError(errorText(err)) });
  };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Card>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2" noValidate>
        <Field label="Kind">
          {(p) => (
            <select {...p} className={inputClassName} value={f.kind} onChange={set("kind")}>
              <option value="copyright">Copyright (DMCA)</option>
              <option value="legal">Legal (court order, police, regulator)</option>
              <option value="other">Other</option>
            </select>
          )}
        </Field>
        <Field label="Received on">{(p) => <Input {...p} type="date" value={f.receivedAt} onChange={set("receivedAt")} />}</Field>
        <Field label="Requester's name">{(p) => <Input {...p} value={f.name} onChange={set("name")} maxLength={120} />}</Field>
        <Field label="Requester's email">{(p) => <Input {...p} type="email" value={f.email} onChange={set("email")} maxLength={200} />}</Field>
        <Field label="Organisation (optional)">{(p) => <Input {...p} value={f.organisation} onChange={set("organisation")} maxLength={120} />}</Field>
        <Field label="Link to the post in Beryl" hint="A Channels post (/channels/v/…) or a Community post (…/post/…).">
          {(p) => <Input {...p} value={f.contentUrl} onChange={set("contentUrl")} maxLength={500} />}
        </Field>
        <Field label="What the request says" className="sm:col-span-2" error={error ?? undefined}>
          {(p) => <textarea {...p} className={cn(inputClassName, "h-28 py-2")} value={f.description} onChange={set("description")} maxLength={4000} />}
        </Field>
        <Button type="submit" className="self-start" loading={log.isPending} loadingText="Saving…">
          Save request
        </Button>
      </form>
    </Card>
  );
}
