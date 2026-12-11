import OpenAI from "openai";
import { z } from "zod";
import { env, type AiProviderName } from "./config";
import type { NotionIdeaSnapshot } from "./notion";
import type { DiscussionMessage } from "./slack/slack";

export const IdeaSummarySchema = z.object({
  title: z.string().min(1),
  summary: z.string().min(1),
  problem_context: z.string().nullable(),
  status_suggestion: z.enum([
    "suggested",
    "needs_review",
    "developing",
    "on_hold",
    "rejected",
    "done",
  ]),
  decisions: z.array(z.string()).default([]),
  open_questions: z.array(z.string()).default([]),
  action_ready: z.boolean(),
});

export type IdeaSummary = z.infer<typeof IdeaSummarySchema>;

export const IdeaChangeProposalSchema = z.object({
  current: IdeaSummarySchema,
  changes: z.array(
    z.object({
      kind: z.enum(["direction", "decision", "question", "context", "other"]),
      description: z.string().min(1),
      source_message_ts: z.array(z.string().min(1)).min(1),
    }),
  ),
});

export type IdeaChangeProposal = z.infer<typeof IdeaChangeProposalSchema>;

export interface IdeaSummarizer {
  summarizeIdea(threadText: string): Promise<IdeaSummary>;
  proposeChanges(input: {
    fullThread: DiscussionMessage[];
    changedMessages: DiscussionMessage[];
    currentNotion: NotionIdeaSnapshot;
  }): Promise<IdeaChangeProposal>;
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

  async proposeChanges(input: {
    fullThread: DiscussionMessage[];
    changedMessages: DiscussionMessage[];
    currentNotion: NotionIdeaSnapshot;
  }): Promise<IdeaChangeProposal> {
    const response = await this.client.chat.completions.create({
      model: this.model,
      messages: [{ role: "user", content: buildChangePrompt(input) }],
      response_format: { type: "json_object" },
      temperature: 0.2,
    });
    const content = response.choices[0]?.message?.content;
    if (!content) throw new Error("AI change proposal failed");
    const proposal = IdeaChangeProposalSchema.parse(JSON.parse(content));
    const changedTs = new Set(input.changedMessages.map((message) => message.ts));
    if (proposal.changes.some((change) =>
      change.source_message_ts.some((ts) => !changedTs.has(ts))
    )) {
      throw new Error("AI proposal cited a message outside the new discussion");
    }
    return proposal;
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

function buildChangePrompt(input: {
  fullThread: DiscussionMessage[];
  changedMessages: DiscussionMessage[];
  currentNotion: NotionIdeaSnapshot;
}) {
  const { currentNotion } = input;
  return `
너는 제품팀의 기획 논의 변경 이력을 정리한다. 전체 Slack 대화는 맥락이고, 변경 대상으로 표시된 메시지만 이번 반영 후보이다.
기존 Notion의 현재 내용을 기준으로 새로 제기된 의문, 방향 변경, 수정, 명시적 철회를 빠짐없이 시간순 changes에 기록하라.
중간에 방향이 여러 번 바뀌었으면 각 중요한 변경을 별도 항목으로 남겨라. 기존 내용을 조용히 지우거나 과거 결정을 현재 결론처럼 쓰지 마라.
농담, 밈, 이모지, 단순 동의, 의미 없는 반복은 제외하라. 합의되지 않은 의견은 결정이 아닌 질문이나 검토 중인 방향으로 표시하라.
각 변경에는 근거가 된 이번 메시지의 ts를 반드시 포함하라. 근거가 없는 변경은 만들지 마라.
current는 반영 후 페이지 맨 위에 보여줄 최신 상태이다. 의미 있는 변경이 없다면 changes를 빈 배열로 반환하고 기존 내용을 유지하라.
모든 문장은 한국어로 쓰고 JSON만 반환하라.

반환 형식:
{
  "current": {
    "title": "...", "summary": "...", "problem_context": "... 또는 null",
    "status_suggestion": "suggested | needs_review | developing | on_hold | rejected | done",
    "decisions": ["..."], "open_questions": ["..."], "action_ready": false
  },
  "changes": [{"kind": "direction | decision | question | context | other", "description": "이전 내용과 달라진 점", "source_message_ts": ["메시지 ts"]}]
}

기존 Notion 현재 내용:
${JSON.stringify({
    title: currentNotion.title,
    summary: currentNotion.summary,
    problemContext: currentNotion.problemContext,
    decisions: currentNotion.decisions,
    openQuestions: currentNotion.openQuestions,
    status: currentNotion.status,
  })}

이번에 추가되거나 수정된 메시지:
${JSON.stringify(input.changedMessages)}

전체 대화 맥락:
${JSON.stringify(input.fullThread)}
`;
}

function buildIdeaSummaryPrompt(threadText: string) {
  return `
너는 제품팀의 기획 논의를 정리하는 어시스턴트다.
아래 Slack 원문과 스레드 댓글을 읽고 기획 아이디어를 구조화하라.

원칙:
- Slack에 명시되지 않은 내용을 확정된 사실처럼 쓰지 않는다.
- 원문과 댓글을 시간순으로 읽고 전체 논의의 흐름을 반영한다.
- 마지막 댓글만 결론으로 간주하지 않는다.
- 단순 제안과 명시적으로 합의된 결정을 구분한다.
- 의견 충돌만 있고 합의가 없으면 결정사항이 아니라 남은 질문으로 분류한다.
- 후반에 명시적으로 합의된 내용은 이전 제안보다 우선하되, 합의가 불분명하면 확정하지 않는다.
- 결정된 내용과 남은 질문을 분리한다.
- 실행 항목으로 넘길 만큼 범위가 명확한지 action_ready로 판단한다.
- 한국어로 작성한다.
- JSON만 반환한다.

반환 형식:
{
  "title": "...",
  "summary": "...",
  "problem_context": "... 또는 null",
  "status_suggestion": "suggested | needs_review | developing | on_hold | rejected | done",
  "decisions": ["..."],
  "open_questions": ["..."],
  "action_ready": false
}

Slack 논의:
${threadText}
`;
}
