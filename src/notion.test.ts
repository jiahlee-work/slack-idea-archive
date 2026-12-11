import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IdeaChangeProposal } from "./ai";
import type { IdeaRecord } from "./storage/idea-repository";
import { appendNotionChange, getNotionIdeaSnapshot } from "./notion";

const mocked = vi.hoisted(() => ({
  blocks: [] as any[],
  title: "초기 아이디어",
  append: vi.fn(),
  update: vi.fn(),
  list: vi.fn(),
  retrieve: vi.fn(),
}));

vi.mock("./config", () => ({ env: { NOTION_API_INTEGRATION_TOKEN: "test", NOTION_DATABASE_ID: "database" } }));
vi.mock("@notionhq/client", () => ({
  Client: class {
    blocks = { children: { list: mocked.list, append: mocked.append } };
    pages = { retrieve: mocked.retrieve, update: mocked.update };
  },
}));

function heading(text: string) {
  return { type: "heading_2", heading_2: { rich_text: [{ text: { content: text } }] } };
}

function paragraph(text: string) {
  return { type: "paragraph", paragraph: { rich_text: [{ text: { content: text } }] } };
}

function proposal(title: string, description: string): IdeaChangeProposal {
  return {
    current: {
      title, summary: `${title} 요약`, problem_context: `${title} 맥락`,
      status_suggestion: "needs_review", decisions: [`${title} 결정`],
      open_questions: [`${title} 질문`], action_ready: false,
    },
    changes: [{ kind: "direction", description, source_message_ts: ["2.000"] }],
  };
}

describe("Notion revision history", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.blocks = [
      heading("초기 내용 · 초기 아이디어"), heading("요약"), paragraph("처음 요약"),
      heading("문제와 맥락"), paragraph("처음 맥락"),
      heading("결정사항"), paragraph("• 처음 결정"),
    ];
    mocked.title = "초기 아이디어";
    mocked.list.mockImplementation(async () => ({ results: mocked.blocks, next_cursor: null }));
    mocked.append.mockImplementation(async ({ position, children }: { position: { type: string }; children: any[] }) => {
      expect(position.type).toBe("start");
      mocked.blocks.unshift(...children);
    });
    mocked.update.mockImplementation(async ({ properties }: { properties: Record<string, any> }) => {
      mocked.title = properties["작업"].title[0].text.content;
    });
    mocked.retrieve.mockImplementation(async () => ({
      properties: {
        작업: { title: [{ plain_text: mocked.title }] },
        상태: { select: { name: "검토 필요" } },
      },
      url: "https://notion.so/page",
    }));
  });

  it("prepends each revision, preserves earlier text, and does not duplicate a retried proposal", async () => {
    const idea = {
      notion_page_id: "page-1", notion_url: "https://notion.so/page",
      title: "초기 아이디어", summary: "처음 요약", raw_json: "{}",
    } as IdeaRecord;

    await appendNotionChange(idea, "revision-1", proposal("첫 수정", "첫 방향 변경"));
    await appendNotionChange(idea, "revision-1", proposal("첫 수정", "첫 방향 변경"));
    expect(mocked.append).toHaveBeenCalledOnce();
    expect((await getNotionIdeaSnapshot(idea)).summary).toBe("첫 수정 요약");

    const secondProposal = proposal("두 번째 수정", "두 번째 방향 변경");
    secondProposal.changes.push({
      kind: "question", description: "뒤이어 나온 새 질문", source_message_ts: ["3.000"],
    });
    await appendNotionChange(idea, "revision-2", secondProposal);
    const snapshot = await getNotionIdeaSnapshot(idea);
    expect(snapshot.title).toBe("두 번째 수정");
    expect(snapshot.summary).toBe("두 번째 수정 요약");
    expect(snapshot.latestChanges).toEqual([
      expect.stringContaining("뒤이어 나온 새 질문"),
      expect.stringContaining("두 번째 방향 변경"),
    ]);
    expect(mocked.blocks[0].heading_2.rich_text[0].text.content).toBe("최신 내용 · revision-2");
    expect(JSON.stringify(mocked.blocks)).toContain("최신 내용 · revision-1");
    expect(JSON.stringify(mocked.blocks)).toContain("처음 요약");
    expect(mocked.append).toHaveBeenCalledTimes(2);
  });
});
