"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ImagePlus, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Field, Input } from "@/components/ui/input";
import { ChoiceList } from "@/components/settings/choice-list";
import { uploadMedia, validateFileForPurpose } from "@/lib/media-upload";
import {
  COMMUNITY_DESCRIPTION_MAX,
  COMMUNITY_NAME_MAX,
  COMMUNITY_RULE_DETAILS_MAX,
  COMMUNITY_RULE_TITLE_MAX,
  COMMUNITY_RULES_MAX,
  COMMUNITY_TOPICS,
} from "@/lib/community-config";
import type { CommunityFormInput } from "@/hooks/use-communities";
import type { UploadedAssetRef } from "@/types/media";
import type { CommunityItem } from "@/types/api";

export interface CommunityFormValues extends CommunityFormInput {
  bannerFile: File | null;
  avatarFile: File | null;
  removeBanner: boolean;
  removeAvatar: boolean;
}

interface CommunityFormProps {
  initial?: CommunityItem;
  submitLabel: string;
  pendingLabel: string;
  pending: boolean;
  error: string | null;
  onSubmit: (values: CommunityFormValues) => void;
  onCancel?: () => void;
}

/** Phase C-2: create or edit a community: name, description, topic, banner, avatar, rules and join type. */
export function CommunityForm({
  initial,
  submitLabel,
  pendingLabel,
  pending,
  error,
  onSubmit,
  onCancel,
}: CommunityFormProps) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [topic, setTopic] = useState(initial?.topic ?? "");
  const [joinType, setJoinType] = useState<"open" | "request">(
    initial?.joinType ?? "open",
  );
  const [rules, setRules] = useState<{ title: string; details: string }[]>(
    initial?.rules.map((r) => ({
      title: r.title,
      details: r.details ?? "",
    })) ?? [{ title: "Be kind and respectful", details: "" }],
  );
  const [bannerFile, setBannerFile] = useState<File | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [removeBanner, setRemoveBanner] = useState(false);
  const [removeAvatar, setRemoveAvatar] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const bannerPreview = useMemo(
    () => (bannerFile ? URL.createObjectURL(bannerFile) : null),
    [bannerFile],
  );
  const avatarPreview = useMemo(
    () => (avatarFile ? URL.createObjectURL(avatarFile) : null),
    [avatarFile],
  );
  useEffect(
    () => () => void (bannerPreview && URL.revokeObjectURL(bannerPreview)),
    [bannerPreview],
  );
  useEffect(
    () => () => void (avatarPreview && URL.revokeObjectURL(avatarPreview)),
    [avatarPreview],
  );
  const bannerShown =
    bannerPreview ?? (removeBanner ? null : (initial?.bannerUrl ?? null));
  const avatarShown =
    avatarPreview ?? (removeAvatar ? null : (initial?.avatarUrl ?? null));

  const pick = (
    file: File | undefined,
    set: (f: File | null) => void,
    clearRemove: () => void,
  ) => {
    if (!file) return;
    const check = validateFileForPurpose(file, "community_image");
    if (!check.ok) {
      setLocalError(check.message);
      return;
    }
    setLocalError(null);
    set(file);
    clearRemove();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 3)
      return setLocalError("Use at least 3 characters for the name.");
    if (!topic) return setLocalError("Choose a topic.");
    setLocalError(null);
    onSubmit({
      name: name.trim(),
      description: description.trim(),
      topic,
      joinType,
      rules: rules
        .filter((r) => r.title.trim())
        .map((r) => ({
          title: r.title.trim(),
          ...(r.details.trim() ? { details: r.details.trim() } : {}),
        })),
      bannerFile,
      avatarFile,
      removeBanner,
      removeAvatar,
    });
  };

  const textarea =
    "rounded border-hairline border-border-control bg-surface px-3 py-2 text-base text-text placeholder:text-text-muted sm:text-sm";

  return (
    <form
      onSubmit={submit}
      aria-label={submitLabel}
      className="flex flex-col gap-5"
    >
      {/* Banner and avatar */}
      <div>
        <div className="relative aspect-[3/1] w-full overflow-hidden rounded-card bg-surface-raised">
          {bannerShown && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={bannerShown}
              alt="Banner preview"
              className="h-full w-full object-cover"
            />
          )}
          <div className="absolute inset-0 flex items-center justify-center gap-2">
            <label className="flex h-11 cursor-pointer items-center gap-2 rounded-full bg-black/60 px-4 text-sm font-medium text-white hover:bg-black/75">
              <ImagePlus className="h-5 w-5" aria-hidden="true" />{" "}
              {bannerShown ? "Change banner" : "Add a banner"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) =>
                  pick(e.target.files?.[0], setBannerFile, () =>
                    setRemoveBanner(false),
                  )
                }
              />
            </label>
            {bannerShown && (
              <IconButton
                label="Remove banner"
                icon={<Trash2 className="h-5 w-5" aria-hidden="true" />}
                onClick={() => {
                  setBannerFile(null);
                  setRemoveBanner(true);
                }}
                className="bg-black/60 text-white hover:bg-black/75 hover:text-white"
              />
            )}
          </div>
        </div>
        <div className="-mt-8 ml-4 flex items-end gap-3">
          <div className="relative h-20 w-20 overflow-hidden rounded-lg border-4 border-bg bg-surface-raised">
            {avatarShown && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={avatarShown}
                alt="Avatar preview"
                className="h-full w-full object-cover"
              />
            )}
          </div>
          <label className="mb-1 flex h-11 cursor-pointer items-center gap-2 rounded-full px-3 text-sm font-medium text-accent-text hover:bg-surface-raised">
            <ImagePlus className="h-5 w-5" aria-hidden="true" />{" "}
            {avatarShown ? "Change avatar" : "Add an avatar"}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(e) =>
                pick(e.target.files?.[0], setAvatarFile, () =>
                  setRemoveAvatar(false),
                )
              }
            />
          </label>
          {avatarShown && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mb-1"
              onClick={() => {
                setAvatarFile(null);
                setRemoveAvatar(true);
              }}
            >
              Remove
            </Button>
          )}
        </div>
      </div>

      <Field
        label="Name"
        hint={`${name.trim().length}/${COMMUNITY_NAME_MAX}. Names are unique on Beryl.`}
      >
        {(props) => (
          <Input
            {...props}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={COMMUNITY_NAME_MAX}
            required
          />
        )}
      </Field>
      <Field
        label="Description (optional)"
        hint={`${description.trim().length}/${COMMUNITY_DESCRIPTION_MAX}. What it's about and who it's for.`}
      >
        {(props) => (
          <textarea
            {...props}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={COMMUNITY_DESCRIPTION_MAX}
            rows={3}
            className={textarea}
          />
        )}
      </Field>
      <Field label="Topic">
        {(props) => (
          <select
            {...props}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            required
            className="h-11 rounded border-hairline border-border-control bg-surface px-3 text-base text-text sm:text-sm"
          >
            <option value="" disabled>
              Choose a topic
            </option>
            {COMMUNITY_TOPICS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        )}
      </Field>

      <fieldset className="flex flex-col gap-3">
        <legend className="text-sm font-medium text-text">Rules</legend>
        <p className="-mt-2 text-xs text-text-muted">
          People agree to these before they join. Up to {COMMUNITY_RULES_MAX}.
        </p>
        {rules.map((rule, i) => (
          <div
            key={i}
            className="flex gap-2 rounded-card border-hairline border-border bg-surface p-3"
          >
            <span className="mt-2.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-raised text-xs font-medium text-text">
              {i + 1}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <Input
                aria-label={`Rule ${i + 1}`}
                placeholder="Rule"
                value={rule.title}
                maxLength={COMMUNITY_RULE_TITLE_MAX}
                onChange={(e) =>
                  setRules((list) =>
                    list.map((r, j) =>
                      j === i ? { ...r, title: e.target.value } : r,
                    ),
                  )
                }
              />
              <textarea
                aria-label={`Rule ${i + 1} details`}
                placeholder="Details (optional)"
                value={rule.details}
                maxLength={COMMUNITY_RULE_DETAILS_MAX}
                rows={2}
                onChange={(e) =>
                  setRules((list) =>
                    list.map((r, j) =>
                      j === i ? { ...r, details: e.target.value } : r,
                    ),
                  )
                }
                className={textarea}
              />
            </div>
            <IconButton
              label={`Remove rule ${i + 1}`}
              icon={<Trash2 className="h-5 w-5" aria-hidden="true" />}
              onClick={() => setRules((list) => list.filter((_, j) => j !== i))}
            />
          </div>
        ))}
        {rules.length < COMMUNITY_RULES_MAX && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="self-start"
            onClick={() =>
              setRules((list) => [...list, { title: "", details: "" }])
            }
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> Add a rule
          </Button>
        )}
      </fieldset>

      <ChoiceList
        name="joinType"
        legend="Who can join"
        value={joinType}
        onChange={setJoinType}
        choices={[
          {
            value: "open",
            label: "Anyone",
            description:
              "People join straight away. Anyone on Beryl can read posts.",
          },
          {
            value: "request",
            label: "Ask to join",
            description:
              "Moderators approve each request. Only members see posts.",
          },
        ]}
      />

      {(localError || error) && (
        <p role="alert" className="text-sm text-danger">
          {localError ?? error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" loading={pending} loadingText={pendingLabel}>
          {submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

/** Uploads chosen banner/avatar files for a community and returns the PATCH body for them. */
export async function uploadCommunityImages(
  communityId: string,
  values: Pick<
    CommunityFormValues,
    "bannerFile" | "avatarFile" | "removeBanner" | "removeAvatar"
  >,
) {
  const changes: {
    banner?: UploadedAssetRef | null;
    avatar?: UploadedAssetRef | null;
  } = {};
  if (values.bannerFile)
    changes.banner = await uploadMedia({
      purpose: "community_image",
      targetId: communityId,
      file: values.bannerFile,
    });
  else if (values.removeBanner) changes.banner = null;
  if (values.avatarFile)
    changes.avatar = await uploadMedia({
      purpose: "community_image",
      targetId: communityId,
      file: values.avatarFile,
    });
  else if (values.removeAvatar) changes.avatar = null;
  return changes;
}
