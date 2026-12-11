import { z } from "zod";

export const AI_PROVIDER_VALUES = [
  "gemini",
  "openai",
  "groq",
  "mistral",
  "ollama",
] as const;

export const DB_PROVIDER_VALUES = ["sqlite"] as const;
export const IDEA_LIST_CHANNEL_MODE_VALUES = [
  "off",
  "existing",
  "create",
] as const;

const optionalNonEmptyString = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string().min(1).optional(),
);

const EnvSchema = z.object({
  SLACK_BOT_TOKEN: z.string().min(1),
  SLACK_APP_TOKEN: z.string().min(1),
  SLACK_SIGNING_SECRET: z.string().optional(),

  AI_PROVIDER: z.enum(AI_PROVIDER_VALUES).default("gemini"),
  AI_MODEL: optionalNonEmptyString,
  GEMINI_API_KEY: optionalNonEmptyString,
  OPENAI_API_KEY: optionalNonEmptyString,
  GROQ_API_KEY: optionalNonEmptyString,
  MISTRAL_API_KEY: optionalNonEmptyString,
  OLLAMA_BASE_URL: z.string().url().default("http://localhost:11434/v1"),
  OLLAMA_API_KEY: z.string().min(1).default("ollama"),

  DB_PROVIDER: z.enum(DB_PROVIDER_VALUES).default("sqlite"),
  SQLITE_DATABASE_PATH: z.string().min(1).default("idea-automation.sqlite"),

  NOTION_API_INTEGRATION_TOKEN: z.string().min(1),
  NOTION_DATABASE_ID: z.string().min(1),
  IDEA_REACTION: z.string().min(1).default("bulb"),
  IDEA_LIST_CHANNEL_MODE: z
    .enum(IDEA_LIST_CHANNEL_MODE_VALUES)
    .default("off"),
  IDEA_LIST_CHANNEL_ID: optionalNonEmptyString,
  IDEA_LIST_CHANNEL_NAME: z
    .string()
    .regex(/^[a-z0-9_-]{1,80}$/)
    .default("idea-list"),
  DAILY_DIGEST_TIME: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  ),
  DAILY_DIGEST_TIMEZONE: z.string().min(1).default("Asia/Seoul"),
  DAILY_DIGEST_CHANNEL_ID: optionalNonEmptyString,
}).superRefine((value, context) => {
  if (
    value.IDEA_LIST_CHANNEL_MODE === "existing" &&
    !value.IDEA_LIST_CHANNEL_ID
  ) {
    context.addIssue({
      code: "custom",
      path: ["IDEA_LIST_CHANNEL_ID"],
      message: "IDEA_LIST_CHANNEL_ID is required in existing mode",
    });
  }
  if (
    value.DAILY_DIGEST_TIME &&
    value.IDEA_LIST_CHANNEL_MODE === "off" &&
    !value.DAILY_DIGEST_CHANNEL_ID
  ) {
    context.addIssue({
      code: "custom",
      path: ["DAILY_DIGEST_CHANNEL_ID"],
      message: "Set DAILY_DIGEST_CHANNEL_ID or enable the idea list channel when daily digest is enabled",
    });
  }
});

export const env = EnvSchema.parse(process.env);

export type AiProviderName = (typeof AI_PROVIDER_VALUES)[number];
export type DbProviderName = (typeof DB_PROVIDER_VALUES)[number];
export type IdeaListChannelMode =
  (typeof IDEA_LIST_CHANNEL_MODE_VALUES)[number];

function requireEnvValue(value: string | undefined, key: string) {
  if (!value) {
    throw new Error(`${key} is required when AI_PROVIDER=${env.AI_PROVIDER}`);
  }
}

switch (env.AI_PROVIDER) {
  case "gemini":
    requireEnvValue(env.GEMINI_API_KEY, "GEMINI_API_KEY");
    break;
  case "openai":
    requireEnvValue(env.OPENAI_API_KEY, "OPENAI_API_KEY");
    break;
  case "groq":
    requireEnvValue(env.GROQ_API_KEY, "GROQ_API_KEY");
    break;
  case "mistral":
    requireEnvValue(env.MISTRAL_API_KEY, "MISTRAL_API_KEY");
    break;
  case "ollama":
    break;
}
