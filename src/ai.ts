import OpenAI from "openai";
import { z } from "zod";
import { env, type AiProviderName } from "./config";

export const IdeaSummarySchema = z.object({
  title: z.string().min(1),
  summary: z.string().min(1),
  background: z.string().nullable(),
  problem: z.string().nullable(),
  proposal: z.string().nullable(),
  status_suggestion: z.enum([
    "suggested",
    "needs_review",
    "developing",
    "on_hold",
    "rejected",
    "done",
  ]),
  owner_candidates: z.array(z.string()).default([]),
  decisions: z.array(z.string()).default([]),
  open_questions: z.array(z.string()).default([]),
  action_ready: z.boolean(),
});

export type IdeaSummary = z.infer<typeof IdeaSummarySchema>;

export interface IdeaSummarizer {
  summarizeIdea(threadText: string): Promise<IdeaSummary>;
}

type OpenAICompatibleProviderConfig = {
  apiKey: string;
  baseURL?: string;
  model: string;
};

const providerDefaults: Record<
  AiProviderName,
  Omit<OpenAICompatibleProviderConfig, "apiKey"> & { apiKey?: string }
> = {
  gemini: {
    apiKey: env.GEMINI_API_KEY,
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    model: "gemini-3.5-flash-lite",
  },
  openai: {
    apiKey: env.OPENAI_API_KEY,
    model: "gpt-4.1-mini",
  },
  groq: {
    apiKey: env.GROQ_API_KEY,
    baseURL: "https://api.groq.com/openai/v1",
    model: "openai/gpt-oss-20b",
  },
  mistral: {
    apiKey: env.MISTRAL_API_KEY,
    baseURL: "https://api.mistral.ai/v1",
    model: "mistral-small-latest",
  },
  ollama: {
    apiKey: env.OLLAMA_API_KEY,
    baseURL: env.OLLAMA_BASE_URL,
    model: "llama3.1:8b",
  },
};

class OpenAICompatibleIdeaSummarizer implements IdeaSummarizer {
  private readonly client: OpenAI;
  private readonly model: string;

  constructor(config: OpenAICompatibleProviderConfig) {
    this.client = new OpenAI({
      apiKey: config.apiKey,
      baseURL: config.baseURL,
    });
    this.model = config.model;
  }

  async summarizeIdea(threadText: string): Promise<IdeaSummary> {
    const response = await this.client.chat.completions.create({
      model: this.model,
      messages: [{ role: "user", content: buildIdeaSummaryPrompt(threadText) }],
      response_format: { type: "json_object" },
      temperature: 0.2,
    });

    const content = response.choices[0]?.message?.content;
    if (!content) throw new Error("AI summary failed");

    return IdeaSummarySchema.parse(JSON.parse(content));
  }
}

export function createIdeaSummarizer(
  provider: AiProviderName,
): IdeaSummarizer {
  const defaults = providerDefaults[provider];
  if (!defaults.apiKey) {
    throw new Error(`Missing API key for AI_PROVIDER=${provider}`);
  }

  return new OpenAICompatibleIdeaSummarizer({
    ...defaults,
    apiKey: defaults.apiKey,
    model: env.AI_MODEL ?? defaults.model,
  });
}

export const ideaSummarizer = createIdeaSummarizer(env.AI_PROVIDER);

function buildIdeaSummaryPrompt(threadText: string) {
  return `
너는 제품팀의 기획 논의를 정리하는 어시스턴트다.
아래 Slack 원문과 스레드 댓글을 읽고 기획 아이디어를 구조화하라.

원칙:
- Slack에 명시되지 않은 내용을 확정된 사실처럼 쓰지 않는다.
- 결정된 내용과 남은 질문을 분리한다.
- 담당자가 명시되지 않았으면 owner_candidates는 빈 배열로 둔다.
- 실행 항목으로 넘길 만큼 범위가 명확한지 action_ready로 판단한다.
- 한국어로 작성한다.
- JSON만 반환한다.

반환 형식:
{
  "title": "...",
  "summary": "...",
  "background": "... 또는 null",
  "problem": "... 또는 null",
  "proposal": "... 또는 null",
  "status_suggestion": "suggested | needs_review | developing | on_hold | rejected | done",
  "owner_candidates": ["Slack user id"],
  "decisions": ["..."],
  "open_questions": ["..."],
  "action_ready": false
}

Slack 논의:
${threadText}
`;
}
