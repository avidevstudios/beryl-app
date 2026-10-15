import { z } from "zod";
import { uploadedAssetRefSchema } from "@/validators/media";
import {
  COMMUNITY_DESCRIPTION_MAX,
  COMMUNITY_NAME_MAX,
  COMMUNITY_NAME_MIN,
  COMMUNITY_POST_MAX_LENGTH,
  COMMUNITY_POST_MAX_PHOTOS,
  COMMUNITY_RULE_DETAILS_MAX,
  COMMUNITY_RULE_TITLE_MAX,
  COMMUNITY_RULES_MAX,
  COMMUNITY_TOPIC_VALUES,
} from "@/lib/community-config";

// Phase C-2: communities. Every route validates with these; the services re-check permissions.

export const objectIdSchema = z
  .string()
  .regex(/^[0-9a-f]{24}$/i, "Invalid id.");

const name = z
  .string()
  .trim()
  .min(
    COMMUNITY_NAME_MIN,
    `Use at least ${COMMUNITY_NAME_MIN} characters for the name.`,
  )
  .max(
    COMMUNITY_NAME_MAX,
    `Keep the name under ${COMMUNITY_NAME_MAX} characters.`,
  );
const description = z
  .string()
  .trim()
  .max(
    COMMUNITY_DESCRIPTION_MAX,
    `Keep the description under ${COMMUNITY_DESCRIPTION_MAX} characters.`,
  );
const topic = z.enum(COMMUNITY_TOPIC_VALUES, {
  errorMap: () => ({ message: "Choose a topic." }),
});
const rules = z
  .array(
    z.object({
      title: z
        .string()
        .trim()
        .min(1, "Each rule needs a title.")
        .max(
          COMMUNITY_RULE_TITLE_MAX,
          `Keep rule titles under ${COMMUNITY_RULE_TITLE_MAX} characters.`,
        ),
      details: z
        .string()
        .trim()
        .max(
          COMMUNITY_RULE_DETAILS_MAX,
          `Keep rule details under ${COMMUNITY_RULE_DETAILS_MAX} characters.`,
        )
        .optional(),
    }),
  )
  .max(COMMUNITY_RULES_MAX, `Up to ${COMMUNITY_RULES_MAX} rules.`);
const joinType = z.enum(["open", "request"]);

export const createCommunitySchema = z.object({
  name,
  description: description.optional(),
  topic,
  rules: rules.default([]),
  joinType: joinType.default("open"),
});

export const updateCommunitySchema = z
  .object({
    name: name.optional(),
    description: description.optional(),
    topic: topic.optional(),
    rules: rules.optional(),
    joinType: joinType.optional(),
    banner: uploadedAssetRefSchema.nullable().optional(),
    avatar: uploadedAssetRefSchema.nullable().optional(),
  })
  .refine((body) => Object.values(body).some((v) => v !== undefined), {
    message: "Nothing to change.",
  });

export const listCommunitiesQuerySchema = z.object({
  q: z.string().trim().max(COMMUNITY_NAME_MAX).optional(),
  topic: topic.optional(),
  slug: z
    .string()
    .trim()
    .max(60)
    .regex(/^[a-z0-9-]+$/)
    .optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

export const joinCommunitySchema = z.object({ acceptRules: z.boolean() });
export const muteCommunitySchema = z.object({ muted: z.boolean() });
export const moderatorSchema = z.object({ moderator: z.boolean() });
export const answerRequestSchema = z.object({ approve: z.boolean() });
export const pinSchema = z.object({ postId: objectIdSchema.nullable() });

export const createPostSchema = z
  .object({
    text: z
      .string()
      .max(COMMUNITY_POST_MAX_LENGTH * 2)
      .optional(),
    media: z
      .array(uploadedAssetRefSchema)
      .max(
        COMMUNITY_POST_MAX_PHOTOS,
        `Up to ${COMMUNITY_POST_MAX_PHOTOS} photos, or 1 video.`,
      )
      .optional(),
    parentId: objectIdSchema.optional(),
  })
  .refine(
    (body) => (body.text?.trim().length ?? 0) <= COMMUNITY_POST_MAX_LENGTH,
    { message: `Keep posts under ${COMMUNITY_POST_MAX_LENGTH} characters.` },
  )
  .refine(
    (body) =>
      (body.text?.trim().length ?? 0) > 0 || (body.media?.length ?? 0) > 0,
    { message: "Write something or add a photo or video." },
  );

export const communityFeedQuerySchema = z.object({
  sort: z.enum(["latest", "top", "media"]).default("latest"),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

export const homeFeedQuerySchema = z.object({
  sort: z.enum(["latest", "top"]).default("latest"),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

export const pageQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
