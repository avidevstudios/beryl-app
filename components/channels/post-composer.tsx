"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ChevronLeft, ArrowRight, ImagePlus, Music, Video, X } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Tabs } from "@/components/ui/tabs";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import { ChannelSetupForm } from "@/components/onboarding/channel-setup-form";
import { SongPicker } from "@/components/songs/song-picker";
import { SongClipEditor, defaultSongSettings, type SongSettings } from "@/components/songs/song-clip-editor";
import { FeedPost } from "@/components/channels/feed/feed-post";
import { isTopmostTrap, useFocusTrap } from "@/hooks/use-focus-trap";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useMediaUpload } from "@/hooks/use-media-upload";
import { usePostVideo } from "@/hooks/use-videos";
import { uploadMedia, validateFileForPurpose } from "@/lib/media-upload";
import { MAX_PHOTOS_PER_POST, MAX_VIDEO_CAPTION_LENGTH } from "@/lib/channel-config";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { PostSong, SongItem, VideoPost } from "@/types/api";
import type { UploadedAssetRef } from "@/types/media";

type Kind = "video" | "photos";

export const COMPOSER_STEPS = ["media", "arrange", "song", "caption"] as const;
type Step = (typeof COMPOSER_STEPS)[number];
const STEP_TITLES: Record<Step, string> = { media: "Choose media", arrange: "Arrange", song: "Add a song", caption: "Caption" };

interface PhotoItem {
  id: number;
  file: File;
  previewUrl: string;
  status: "uploading" | "ready" | "error";
  progress: number;
  asset?: UploadedAssetRef;
  message?: string;
}

interface Me {
  userId: string;
  username: string;
  name: string;
  avatarUrl: string | null;
}

/**
 * Phase C-1: post a video (up to 3 minutes) or 1 to 10 photos, with a
 * caption. Files go straight to Cloudinary (signed upload, own folder) and
 * the server verifies each one before the post exists. Without a channel,
 * the existing channel setup comes first.
 *
 * Phase C-3: step by step: choose media, arrange it, add a song (optional),
 * caption, then a full-screen preview like the feed before posting. Files
 * upload in the background while the person carries on.
 */
export function PostComposer({ onClose, initialSong = null }: { onClose: () => void; initialSong?: SongItem | null }) {
  const { data: me } = useCurrentUser();
  const user = me?.user;

  if (user?.hasChannel) {
    return <ComposerSteps me={{ userId: user.userId, username: user.username, name: user.name, avatarUrl: user.avatarUrl }} initialSong={initialSong} onDone={onClose} />;
  }
  return (
    <Dialog title="New post" onClose={onClose}>
      {!user ? (
        <div className="flex justify-center py-6">
          <Spinner className="h-5 w-5" />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-text">Create your channel first. It&apos;s where your posts live.</p>
          <ChannelSetupForm defaultUsername={user.username} defaultDisplayName={user.name} avatarUrl={user.avatarUrl} onSkip={onClose} submitLabel="Create channel" />
        </div>
      )}
    </Dialog>
  );
}

function ComposerSteps({ me, initialSong, onDone }: { me: Me; initialSong: SongItem | null; onDone: () => void }) {
  const [step, setStep] = useState<Step>("media");
  const [previewing, setPreviewing] = useState(false);
  const [kind, setKind] = useState<Kind>("video");
  const [caption, setCaption] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [song, setSong] = useState<SongItem | null>(initialSong);
  const [settings, setSettings] = useState<SongSettings | null>(initialSong ? defaultSongSettings(initialSong) : null);
  const [picking, setPicking] = useState(false);
  const post = usePostVideo();
  const { toast } = useToast();

  // Video: one file.
  const video = useMediaUpload("channel_video", me.userId);
  const videoFile = video.state.status === "idle" ? null : video.state.file;
  const videoPreview = useMemo(() => (videoFile ? URL.createObjectURL(videoFile) : null), [videoFile]);
  useEffect(
    () => () => {
      if (videoPreview) URL.revokeObjectURL(videoPreview);
    },
    [videoPreview]
  );

  // Photos: up to MAX_PHOTOS_PER_POST, each uploaded on its own with its own progress.
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const nextId = useRef(1);
  const controllers = useRef(new Map<number, AbortController>());
  useEffect(
    () => () => {
      for (const c of controllers.current.values()) c.abort();
    },
    []
  );
  // Previews are freed when a photo is removed, and all of them when the composer closes.
  const latest = useRef<PhotoItem[]>([]);
  latest.current = photos;
  useEffect(() => () => latest.current.forEach((p) => URL.revokeObjectURL(p.previewUrl)), []);

  const updatePhoto = (id: number, next: Partial<PhotoItem>) => setPhotos((list) => list.map((p) => (p.id === id ? { ...p, ...next } : p)));

  const addPhotos = (files: FileList | null) => {
    if (!files) return;
    setError(null);
    const room = MAX_PHOTOS_PER_POST - photos.length;
    const chosen = Array.from(files).slice(0, room);
    if (files.length > room) setError(`A post can have up to ${MAX_PHOTOS_PER_POST} photos.`);
    for (const file of chosen) {
      const id = nextId.current++;
      const item: PhotoItem = { id, file, previewUrl: URL.createObjectURL(file), status: "uploading", progress: 0 };
      const check = validateFileForPurpose(file, "channel_post_photo");
      if (!check.ok) {
        setPhotos((list) => [...list, { ...item, status: "error", message: check.message }]);
        continue;
      }
      setPhotos((list) => [...list, item]);
      const controller = new AbortController();
      controllers.current.set(id, controller);
      uploadMedia({
        purpose: "channel_post_photo",
        targetId: me.userId,
        file,
        signal: controller.signal,
        onProgress: (progress) => updatePhoto(id, { progress }),
      })
        .then((asset) => updatePhoto(id, { status: "ready", asset, progress: 1 }))
        .catch((err: unknown) => {
          if (!controller.signal.aborted) updatePhoto(id, { status: "error", message: err instanceof Error ? err.message : "Upload failed." });
        })
        .finally(() => controllers.current.delete(id));
    }
  };

  const removePhoto = (id: number) => {
    controllers.current.get(id)?.abort();
    const gone = photos.find((p) => p.id === id);
    if (gone) URL.revokeObjectURL(gone.previewUrl);
    setPhotos((list) => list.filter((p) => p.id !== id));
  };

  const movePhoto = (index: number, by: -1 | 1) =>
    setPhotos((list) => {
      const to = index + by;
      if (to < 0 || to >= list.length) return list;
      const next = [...list];
      const [moved] = next.splice(index, 1);
      next.splice(to, 0, moved!);
      return next;
    });

  const hasMedia = kind === "video" ? video.state.status !== "idle" && video.state.status !== "error" : photos.some((p) => p.status !== "error");
  const photosReady = photos.length > 0 && photos.every((p) => p.status === "ready");
  const ready = kind === "video" ? video.state.status === "ready" : photosReady;
  const uploading = kind === "video" ? video.state.status === "uploading" : photos.some((p) => p.status === "uploading");

  const stepIndex = COMPOSER_STEPS.indexOf(step);
  const go = (to: number) => {
    setError(null);
    setStep(COMPOSER_STEPS[Math.max(0, Math.min(COMPOSER_STEPS.length - 1, to))] ?? "media");
  };

  const chosenSong: PostSong | null = song && settings ? { ...song, ...settings } : null;

  const submit = () => {
    if (!ready) return;
    setError(null);
    const text = caption.trim();
    const input = kind === "video" && video.state.status === "ready" ? { media: video.state.asset } : { photos: photos.map((p) => p.asset!).filter(Boolean) };
    post.mutate(
      { ...input, ...(text ? { caption: text } : {}), ...(song && settings ? { song: { songId: song.songId, ...settings } } : {}) },
      {
        onSuccess: () => {
          toast({ title: "Posted", tone: "success" });
          onDone();
        },
        onError: (err) => {
          setPreviewing(false);
          setError(err instanceof ApiError ? err.message : "Couldn't post. Try again.");
        },
      }
    );
  };

  // The post as people will see it, built from the local files.
  const previewPost: VideoPost = {
    videoId: "preview",
    kind,
    channel: { userId: me.userId, username: me.username, displayName: me.name, avatarUrl: me.avatarUrl },
    url: kind === "video" ? (videoPreview ?? "") : (photos[0]?.previewUrl ?? ""),
    photos: kind === "photos" ? photos.filter((p) => p.status !== "error").map((p) => ({ url: p.previewUrl, width: null, height: null })) : [],
    posterUrl: "",
    width: null,
    height: null,
    durationSeconds: null,
    caption: caption.trim() || null,
    createdAt: new Date().toISOString(),
    likeCount: 0,
    commentCount: 0,
    viewCount: 0,
    shareCount: 0,
    likedByMe: false,
    isMine: true,
    followingChannel: true,
    song: chosenSong,
  };

  const last = stepIndex === COMPOSER_STEPS.length - 1;
  const footer = (
    <div className="flex w-full items-center gap-2">
      {stepIndex > 0 ? (
        <Button variant="ghost" onClick={() => go(stepIndex - 1)}>
          <ChevronLeft className="h-5 w-5" aria-hidden="true" /> Back
        </Button>
      ) : (
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      )}
      <span className="flex-1" />
      {last ? (
        <Button onClick={() => setPreviewing(true)} disabled={!hasMedia}>
          Preview
        </Button>
      ) : (
        <Button onClick={() => go(stepIndex + 1)} disabled={!hasMedia}>
          Next <ArrowRight className="h-5 w-5" aria-hidden="true" />
        </Button>
      )}
    </div>
  );

  return (
    <>
      <Dialog
        title="New post"
        description={
          <span data-testid="composer-step">
            Step {stepIndex + 1} of {COMPOSER_STEPS.length}: {STEP_TITLES[step]}
          </span>
        }
        onClose={onDone}
        footer={footer}
      >
        <ol aria-hidden="true" className="mb-4 flex gap-1">
          {COMPOSER_STEPS.map((s, i) => (
            <li key={s} className={cn("h-1 flex-1 rounded-full", i <= stepIndex ? "bg-accent" : "bg-surface-raised")} />
          ))}
        </ol>

        {step === "media" && (
          <div className="flex flex-col gap-4">
            <Tabs
              label="Post type"
              variant="segmented"
              value={kind}
              onChange={(k) => {
                setKind(k);
                setError(null);
              }}
              items={[
                { value: "video", label: "Video" },
                { value: "photos", label: "Photos" },
              ]}
            />
            {kind === "video" ? (
              <div className="flex flex-col gap-2">
                <FilePick
                  icon={<Video className="h-5 w-5 text-text-muted" aria-hidden="true" />}
                  label={videoFile ? "Choose a different video" : "Choose a video (up to 3 minutes)"}
                  accept="video/mp4,video/webm,video/quicktime"
                  onFiles={(files) => {
                    const chosen = files?.[0];
                    if (chosen) void video.upload(chosen);
                  }}
                />
                <VideoStatus state={video.state} />
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {photos.length < MAX_PHOTOS_PER_POST && (
                  <FilePick
                    icon={<ImagePlus className="h-5 w-5 text-text-muted" aria-hidden="true" />}
                    label={photos.length === 0 ? `Choose photos (up to ${MAX_PHOTOS_PER_POST})` : "Add more photos"}
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    multiple
                    onFiles={addPhotos}
                  />
                )}
                <p className="text-xs text-text-muted">
                  {photos.length}/{MAX_PHOTOS_PER_POST} photos. You can put them in order next.
                </p>
              </div>
            )}
          </div>
        )}

        {step === "arrange" &&
          (kind === "video" ? (
            <div className="flex flex-col gap-2">
              {videoPreview && <video src={videoPreview} controls muted playsInline className="max-h-72 w-full rounded-card bg-black" />}
              <VideoStatus state={video.state} />
              <Button variant="secondary" onClick={() => go(0)}>
                Choose a different video
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-text-muted">People swipe through your photos in this order.</p>
              <ul aria-label="Photos" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {photos.map((p, i) => (
                  <li key={p.id} className="relative aspect-square overflow-hidden rounded-lg bg-surface-raised">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.previewUrl} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" />
                    <span className="absolute left-1 top-1 rounded-full bg-black/60 px-2 py-0.5 text-xs font-medium text-white">{i + 1}</span>
                    {p.status === "uploading" && (
                      <span className="absolute inset-x-0 top-8 bg-black/60 px-1 py-0.5 text-center text-xs text-white">{Math.round(p.progress * 100)}%</span>
                    )}
                    {p.status === "error" && (
                      <span role="alert" className="absolute inset-x-0 top-8 bg-black/75 px-1 py-0.5 text-center text-xs text-white">
                        {p.message ?? "Upload failed"}
                      </span>
                    )}
                    <IconButton
                      size="sm"
                      label={`Remove photo ${i + 1}`}
                      icon={<X className="h-4 w-4" aria-hidden="true" />}
                      onClick={() => removePhoto(p.id)}
                      className="absolute right-1 top-1 bg-black/60 text-white hover:bg-black/80 hover:text-white"
                    />
                    <div className="absolute inset-x-1 bottom-1 flex justify-between">
                      <IconButton
                        size="sm"
                        label={`Move photo ${i + 1} earlier`}
                        icon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}
                        onClick={() => movePhoto(i, -1)}
                        disabled={i === 0}
                        className="bg-black/60 text-white hover:bg-black/80 hover:text-white disabled:opacity-30"
                      />
                      <IconButton
                        size="sm"
                        label={`Move photo ${i + 1} later`}
                        icon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                        onClick={() => movePhoto(i, 1)}
                        disabled={i === photos.length - 1}
                        className="bg-black/60 text-white hover:bg-black/80 hover:text-white disabled:opacity-30"
                      />
                    </div>
                  </li>
                ))}
              </ul>
              {photos.length < MAX_PHOTOS_PER_POST && (
                <FilePick
                  icon={<ImagePlus className="h-5 w-5 text-text-muted" aria-hidden="true" />}
                  label="Add more photos"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  multiple
                  onFiles={addPhotos}
                />
              )}
            </div>
          ))}

        {step === "song" && (
          <div className="flex flex-col gap-3">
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
              <>
                <p className="text-sm text-text-muted">
                  {kind === "video" ? "Optional. Without a song, your video plays its own sound." : "Optional. With a song, your photos play as a slideshow."}
                </p>
                <Button variant="secondary" onClick={() => setPicking(true)}>
                  <Music className="h-5 w-5" aria-hidden="true" /> Choose a song
                </Button>
              </>
            )}
          </div>
        )}

        {step === "caption" && (
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1.5 text-sm font-medium text-text">
              Caption (optional)
              <textarea
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                maxLength={MAX_VIDEO_CAPTION_LENGTH}
                rows={3}
                className="rounded border-hairline border-border-control bg-surface px-3 py-2 text-base font-normal text-text sm:text-sm"
              />
            </label>
            <p className="text-right text-xs text-text-muted">
              {caption.length}/{MAX_VIDEO_CAPTION_LENGTH}
            </p>
          </div>
        )}

        {error && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {error}
          </p>
        )}
      </Dialog>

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
        <ComposerPreview
          label="Preview of your post"
          onBack={() => setPreviewing(false)}
          onPost={submit}
          posting={post.isPending}
          ready={ready}
          waiting={uploading}
          song={chosenSong}
        >
          <FeedPost
            post={previewPost}
            state={{ liked: false, likeCount: 0, following: true, shareCount: 0, commentCount: 0, caption: previewPost.caption }}
            active
            preload
            preview
            onLike={() => {}}
            onFollow={() => {}}
            onComments={() => {}}
            onShare={() => {}}
            onMore={() => {}}
            onOpenChannel={() => {}}
            onViewed={() => {}}
          />
        </ComposerPreview>
      )}
    </>
  );
}

function FilePick({
  icon,
  label,
  accept,
  multiple,
  onFiles,
}: {
  icon: ReactNode;
  label: string;
  accept: string;
  multiple?: boolean;
  onFiles: (files: FileList | null) => void;
}) {
  return (
    <label className="flex min-h-tap cursor-pointer items-center justify-center gap-2 rounded-card border-hairline border-dashed border-border-control px-4 py-6 text-sm font-medium text-text hover:bg-surface-raised">
      {icon}
      {label}
      <input
        type="file"
        accept={accept}
        multiple={multiple}
        className="sr-only"
        onChange={(e) => {
          onFiles(e.target.files);
          e.target.value = "";
        }}
      />
    </label>
  );
}

function VideoStatus({ state }: { state: ReturnType<typeof useMediaUpload>["state"] }) {
  if (state.status === "uploading") return <Progress label="Uploading video" value={state.progress} />;
  if (state.status === "error")
    return (
      <p role="alert" className="text-sm text-danger">
        {state.message}
      </p>
    );
  if (state.status === "ready") return <p className="text-sm text-text-muted">Video uploaded.</p>;
  return null;
}

/**
 * Phase C-3: the full-screen preview before posting (dark, like the feed and
 * the status viewer), with the song playing. "Back to edit" or Escape goes
 * back; Post posts once every file has uploaded.
 */
export function ComposerPreview({
  label,
  children,
  onBack,
  onPost,
  posting,
  ready,
  waiting,
  song,
}: {
  label: string;
  children: ReactNode;
  onBack: () => void;
  onPost: () => void;
  posting: boolean;
  ready: boolean;
  waiting: boolean;
  song?: PostSong | null;
}) {
  const ref = useFocusTrap<HTMLDivElement>({ focusContainer: true });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isTopmostTrap(ref.current)) onBack();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onBack, ref]);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      data-testid="composer-preview"
      className="dark overlay-dark fixed inset-0 z-overlay flex flex-col items-center justify-center bg-black text-text focus:outline-none"
    >
      <div className="relative h-full w-full sm:aspect-[9/16] sm:h-[calc(100dvh-112px)] sm:w-auto">{children}</div>
      <div className="absolute inset-x-0 top-0 flex items-center gap-2 bg-gradient-to-b from-black/60 to-transparent px-2 pb-6 pt-[max(8px,env(safe-area-inset-top))]">
        <Button variant="secondary" size="sm" onClick={onBack}>
          <ChevronLeft className="h-5 w-5" aria-hidden="true" /> Back to edit
        </Button>
        <span className="flex-1 truncate text-center text-sm font-medium text-white">Preview</span>
        <Button size="sm" onClick={onPost} disabled={!ready} loading={posting} loadingText="Posting…">
          Post
        </Button>
      </div>
      {(waiting || song !== undefined) && (
        <p className="sr-only" aria-live="polite">
          {waiting ? "Still uploading. Post becomes available when it's done." : song ? `With ${song.title} by ${song.artist}` : ""}
        </p>
      )}
      {waiting && <p className="absolute inset-x-0 top-16 text-center text-sm text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]">Still uploading…</p>}
    </div>
  );
}

function Progress({ label, value }: { label: string; value: number }) {
  const pct = Math.round(value * 100);
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm text-text-muted">
        {label}… {pct}%
      </p>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1.5 overflow-hidden rounded-full bg-surface-raised"
      >
        <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
