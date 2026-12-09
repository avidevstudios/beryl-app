"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Music } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs } from "@/components/ui/tabs";
import { Spinner } from "@/components/ui/spinner";
import { MemberPicker } from "@/components/group/member-picker";
import { SongPicker } from "@/components/songs/song-picker";
import { SongClipEditor, defaultSongSettings, type SongSettings } from "@/components/songs/song-clip-editor";
import { StatusViewer } from "@/components/status/status-viewer";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useMediaUpload } from "@/hooks/use-media-upload";
import { useCreateStatus } from "@/hooks/use-status";
import { ApiError } from "@/lib/api-client";
import { MAX_STATUS_TEXT_LENGTH, STATUS_AUDIENCE_LABELS, STATUS_BACKGROUNDS, type StatusAudienceChoice } from "@/lib/status-config";
import { cn } from "@/lib/utils";
import type { SongItem, StatusItem, StatusKind } from "@/types/api";

interface StatusComposerProps {
  currentUserId: string;
  onDone: () => void;
  /** Phase UI: the Status page's Photo, Text and Song tiles open the composer on that kind (Song: a photo, with the song picker open). */
  initialKind?: StatusKind;
  pickSong?: boolean;
}

const KINDS: { value: StatusKind; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "image", label: "Photo" },
  { value: "video", label: "Video" },
];

/**
 * Phase 13a — post a status: text on a coloured background, or a photo /
 * video (signed direct upload, purpose "status") with an optional caption,
 * shared with friends, followers or selected friends.
 *
 * Phase C-3: photos and videos can have a song from the library (which part,
 * and the volumes), and a full-screen preview shows the status as people
 * will see it before it's posted.
 */
export function StatusComposer({ currentUserId, onDone, initialKind = "text", pickSong = false }: StatusComposerProps) {
  const [kind, setKind] = useState<StatusKind>(initialKind);
  const [text, setText] = useState("");
  const [background, setBackground] = useState<string>(STATUS_BACKGROUNDS[0]);
  const [audience, setAudience] = useState<StatusAudienceChoice>("friends");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const upload = useMediaUpload("status", currentUserId);
  const create = useCreateStatus();
  const { data: me } = useCurrentUser();
  const [song, setSong] = useState<SongItem | null>(null);
  const [settings, setSettings] = useState<SongSettings | null>(null);
  const [picking, setPicking] = useState(pickSong);
  const [previewing, setPreviewing] = useState(false);

  const file = upload.state.status === "idle" ? null : upload.state.file;
  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl]
  );

  const switchKind = (next: StatusKind) => {
    setKind(next);
    upload.reset();
    if (next === "text") {
      setSong(null);
      setSettings(null);
    }
    setError(null);
  };

  const toggle = (userId: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });

  const ready = (kind === "text" ? text.trim().length > 0 : upload.state.status === "ready") && (audience !== "custom" || selected.size > 0);

  const post = () => {
    setError(null);
    const media = upload.state.status === "ready" ? upload.state.asset : undefined;
    create.mutate(
      {
        type: kind,
        ...(text.trim() ? { text: text.trim() } : {}),
        ...(kind === "text" ? { backgroundColor: background } : { media }),
        audience,
        ...(audience === "custom" ? { audienceIds: Array.from(selected) } : {}),
        ...(kind !== "text" && song && settings ? { song: { songId: song.songId, ...settings } } : {}),
      },
      {
        onSuccess: onDone,
        onError: (err) => {
          setPreviewing(false);
          setError(err instanceof ApiError ? err.message : "Couldn't post your status.");
        },
      }
    );
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    post();
  };

  // The status as people will see it, from the local file or the text.
  const previewStatus: StatusItem = {
    statusId: "preview",
    type: kind,
    text: text.trim() || null,
    backgroundColor: kind === "text" ? background : null,
    media: kind !== "text" && previewUrl ? { url: previewUrl, width: null, height: null, durationSeconds: null } : null,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    song: kind !== "text" && song && settings ? { ...song, ...settings } : null,
  };
  const canPreview = kind === "text" ? text.trim().length > 0 : previewUrl !== null && upload.state.status !== "error";

  return (
    <>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3 rounded-xl border border-border p-3" aria-label="New status">
        <Tabs label="Status type" items={KINDS} value={kind} onChange={switchKind} />

        {kind === "text" ? (
          <>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={MAX_STATUS_TEXT_LENGTH}
              placeholder="What's on your mind?"
              aria-label="Status text"
              rows={4}
              className="rounded-lg p-4 text-center text-lg font-medium text-white placeholder:text-white/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
              style={{ backgroundColor: background }}
            />
            <div className="flex gap-2" role="radiogroup" aria-label="Background colour">
              {STATUS_BACKGROUNDS.map((color) => (
                <button
                  key={color}
                  type="button"
                  role="radio"
                  aria-checked={background === color}
                  aria-label={`Background ${color}`}
                  onClick={() => setBackground(color)}
                  className={cn("h-7 w-7 rounded-full border-2", background === color ? "border-text" : "border-transparent")}
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>
          </>
        ) : (
          <>
            <label className="flex flex-col gap-1 text-sm text-text-muted">
              {kind === "image" ? "Photo" : "Video (up to 60 seconds)"}
              <input
                type="file"
                accept={kind === "image" ? "image/jpeg,image/png,image/gif,image/webp" : "video/mp4,video/webm,video/quicktime"}
                aria-label={kind === "image" ? "Choose a photo" : "Choose a video"}
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  if (chosen) void upload.upload(chosen);
                }}
                className="text-sm text-text"
              />
            </label>
            {upload.state.status === "uploading" && (
              <p className="flex items-center gap-2 text-sm text-text-muted">
                <Spinner /> Uploading… {Math.round(upload.state.progress * 100)}%
              </p>
            )}
            {upload.state.status === "error" && (
              <p role="alert" className="text-sm text-error">
                {upload.state.message}
              </p>
            )}
            {previewUrl &&
              upload.state.status === "ready" &&
              (kind === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={previewUrl} alt="Preview" className="max-h-64 rounded-lg object-contain" />
              ) : (
                <video src={previewUrl} controls className="max-h-64 rounded-lg" />
              ))}
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={MAX_STATUS_TEXT_LENGTH}
              placeholder="Add a caption (optional)"
              aria-label="Caption"
              className="rounded border border-border bg-surface px-3 py-2 text-sm text-text"
            />
            {song && settings ? (
              <SongClipEditor
                song={song}
                value={settings}
                onChange={setSettings}
                hasOriginalSound={kind === "video"}
                onChangeSong={() => setPicking(true)}
                onRemove={() => {
                  setSong(null);
                  setSettings(null);
                }}
              />
            ) : (
              <Button type="button" variant="secondary" onClick={() => setPicking(true)}>
                <Music className="h-5 w-5" aria-hidden="true" /> Add a song
              </Button>
            )}
          </>
        )}

        <label className="flex items-center justify-between gap-3 text-sm text-text">
          Who can see it
          <select
            value={audience}
            onChange={(e) => setAudience(e.target.value as StatusAudienceChoice)}
            className="rounded border border-border bg-surface px-2 py-1.5 text-sm"
          >
            {(Object.keys(STATUS_AUDIENCE_LABELS) as StatusAudienceChoice[]).map((a) => (
              <option key={a} value={a}>
                {STATUS_AUDIENCE_LABELS[a]}
              </option>
            ))}
          </select>
        </label>
        {audience === "custom" && <MemberPicker currentUserId={currentUserId} selected={selected} onToggle={toggle} />}

        {error && (
          <p role="alert" className="text-sm text-error">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <Button type="submit" disabled={!ready || create.isPending}>
            {create.isPending && <Spinner />}
            Post status
          </Button>
          <Button type="button" variant="secondary" onClick={() => setPreviewing(true)} disabled={!canPreview}>
            Preview
          </Button>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
      {picking && (
        <SongPicker
          onClose={() => setPicking(false)}
          onSelect={(chosen) => {
            setSong(chosen);
            setSettings(defaultSongSettings(chosen));
            setPicking(false);
          }}
        />
      )}
      {previewing && (
        <StatusViewer
          groups={[
            {
              author: { userId: currentUserId, name: me?.user?.name ?? "Me", username: me?.user?.username ?? "", avatarUrl: me?.user?.avatarUrl ?? null },
              statuses: [previewStatus],
              canReply: false,
              isMine: true,
            },
          ]}
          startGroup={0}
          startIndex={0}
          onClose={() => setPreviewing(false)}
          previewActions={
            <>
              <Button type="button" variant="secondary" onClick={() => setPreviewing(false)}>
                Back to edit
              </Button>
              {upload.state.status === "uploading" && <span className="text-sm text-white/80">Still uploading…</span>}
              <Button type="button" onClick={post} disabled={!ready || create.isPending} loading={create.isPending} loadingText="Posting…">
                Post status
              </Button>
            </>
          }
        />
      )}
    </>
  );
}
