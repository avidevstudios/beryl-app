"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, inputClassName, SearchField } from "@/components/ui/input";
import { PageHeader, QueryState, ReasonDialog, StatusWord, Table, Td, When } from "@/components/admin/parts";
import { useAdminAction, useAdminQuery } from "@/hooks/admin/use-admin";
import { qs } from "@/lib/admin/api";
import type { AdminSongRow } from "@/server/admin/songs.service";

/** Phase A-1: the song library with each licence record. Songs are added by npm run songs:seed or songs:import; here they're turned on or off. */
export function AdminSongs() {
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const q = useAdminQuery<{ items: AdminSongRow[] }>(`/api/admin/songs${qs({ q: search, status })}`);
  const set = useAdminAction<{ id: string; status: "active" | "disabled"; reason: string }>((b) => `/api/admin/songs/${b.id}`);
  const [acting, setActing] = useState<AdminSongRow | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSearch(text.trim());
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Songs" description="A song turned off stops playing everywhere; posts and statuses that used it fall back to their own sound." />
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3" role="search">
        <SearchField label="Search songs" placeholder="Title or artist" value={text} onChange={(e) => setText(e.target.value)} className="min-w-[240px]" />
        <Field label="Show">
          {(p) => (
            <select {...p} className={inputClassName} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All</option>
              <option value="active">On</option>
              <option value="disabled">Off</option>
            </select>
          )}
        </Field>
        <Button type="submit" variant="secondary">
          Search
        </Button>
      </form>
      <QueryState isLoading={q.isLoading} error={q.error} empty={(q.data?.items.length ?? 0) === 0} emptyTitle="No songs" emptyText="Add songs with npm run songs:seed or npm run songs:import (docs/SONGS.md).">
        <Table label="Songs" head={["Song", "Licence", "Used", "Status", ""]}>
          {q.data?.items.map((s) => (
            <tr key={s.songId}>
              <Td>
                <span className="font-medium">{s.title}</span>
                <span className="block text-xs text-text-muted">
                  {s.artist}, {Math.floor(s.durationSeconds / 60)}:{String(s.durationSeconds % 60).padStart(2, "0")}
                </span>
              </Td>
              <Td className="max-w-[360px] text-xs">
                <span className="block">
                  {s.licence.type.replace(/_/g, " ")} from {s.licence.source}
                </span>
                <span className="block text-text-muted">
                  Ref {s.licence.reference}, granted by {s.licence.grantedBy} on <When at={s.licence.grantedAt} />
                </span>
                <span className="block text-text-muted">Limits: {s.licence.limits}</span>
              </Td>
              <Td>{s.useCount}</Td>
              <Td>
                <StatusWord status={s.status === "active" ? "ok" : "cancelled"} label={s.status === "active" ? "On" : "Off"} />
              </Td>
              <Td>
                <Button size="sm" variant={s.status === "active" ? "destructive" : "secondary"} onClick={() => setActing(s)}>
                  {s.status === "active" ? "Turn off" : "Turn on"}
                </Button>
              </Td>
            </tr>
          ))}
        </Table>
      </QueryState>
      {acting && (
        <ReasonDialog
          title={acting.status === "active" ? `Turn off "${acting.title}"?` : `Turn on "${acting.title}"?`}
          description={acting.status === "active" ? "It stops playing everywhere at once." : "Check its licence is still valid first."}
          confirmLabel={acting.status === "active" ? "Turn off" : "Turn on"}
          destructive={acting.status === "active"}
          onClose={() => setActing(null)}
          onConfirm={(reason) => set.mutateAsync({ id: acting.songId, status: acting.status === "active" ? "disabled" : "active", reason })}
        />
      )}
    </div>
  );
}
