import { describe, expect, it } from "vitest";
import {
  changeProposalBlocks,
  ideaListProgressBlocks,
  ideaListSummaryBlocks,
  sourceProgressBlocks,
  sourceSummaryBlocks,
} from "./blocks";

const summary = {
  title: "로그인 개선",
  summary: "로그인 단계를 줄이는 아이디어",
  problem_context: "이탈률이 높아 개선 논의가 시작됨",
  status_suggestion: "needs_review" as const,
  decisions: ["소셜 로그인을 먼저 검토"],
  open_questions: ["지원 제공사를 결정해야 함"],
  action_ready: false,
};

const snapshot = {
  title: "로그인 개선",
  summary: "로그인 단계를 줄이는 아이디어",
  problemContext: "이탈률이 높아 개선 논의가 시작됨",
  decisions: ["Google 로그인을 우선 검토"],
  openQuestions: ["Apple 로그인 지원 여부"],
  latestChanges: ["Google 로그인 우선 검토로 방향 변경"],
  status: "진행 중",
  team: "제품팀",
  owners: ["김지아"],
  dueDate: "2026-10-30",
  priority: "높음",
  refreshedAt: "2026-10-07T06:30:00.000Z",
  url: "https://www.notion.so/example",
};

describe("Slack cards", () => {
  it.each([
    {
      version: "original before saving",
      blocks: sourceSummaryBlocks("idea-1", summary),
      status: "검토 필요",
    },
    {
      version: "list before saving",
      blocks: ideaListSummaryBlocks("idea-1", summary, "https://slack.com/source-thread"),
      status: "🟡 검토 필요",
    },
    {
      version: "original after saving",
      blocks: sourceProgressBlocks("idea-1", snapshot),
      status: "🔵 진행 중",
    },
    {
      version: "list after saving",
      blocks: ideaListProgressBlocks("idea-1", snapshot, "https://slack.com/source-thread"),
      status: "🔵 진행 중",
    },
  ])("uses the same title, status label and update action on the $version card", ({ blocks, status }) => {
    expect(blocks[0]).toEqual({
      type: "header",
      text: { type: "plain_text", text: "아이디어 카드" },
    });
    expect(blocks).toContainEqual(expect.objectContaining({
      type: "section",
      text: expect.objectContaining({ text: expect.stringContaining("로그인 개선") }),
    }));

    const fields = blocks.flatMap((block) => block.type === "section" ? block.fields ?? [] : []);
    expect(fields).toContainEqual({ type: "mrkdwn", text: `*상태*\n${status}` });

    const actions = blocks.find((block) => block.type === "actions");
    expect(actions?.elements).toContainEqual({
      type: "button",
      text: { type: "plain_text", text: "업데이트" },
      action_id: "request_notion_changes",
      value: "idea-1",
    });
    expect(blocks).toContainEqual({
      type: "context",
      elements: [{
        type: "mrkdwn",
        text: "Notion에 저장한 뒤 변경사항이 생기면 *업데이트*를 누르거나 최신 댓글에 💡을 달아주세요.",
      }],
    });
  });

  it("keeps the simplified discussion structure in the source summary card", () => {
    const blocks = sourceSummaryBlocks(
      "idea-1",
      summary,
      "https://slack.com/list-card",
    );
    const text = JSON.stringify(blocks);

    expect(text).toContain("문제와 맥락");
    expect(text).toContain("결정사항");
    expect(text).toContain("추가 확인 필요");
    expect(text).toContain("아이디어 목록 채널에서 확인");
    expect(text).not.toContain("제안된 방향");
    expect(text).not.toContain("해결하려는 문제");
  });

  it("shows the latest changes and content before properties in the idea list card", () => {
    const blocks = ideaListProgressBlocks(
      "idea-1",
      snapshot,
      "https://slack.com/source-thread",
    );
    const text = JSON.stringify(blocks);

    expect(text.indexOf("*최신 변경사항*")).toBeLessThan(text.indexOf("*요약*"));
    expect(text.indexOf("*요약*")).toBeLessThan(text.indexOf("*상태*"));
    expect(text).toContain("문제와 맥락");
    expect(text).toContain("결정사항");
    expect(text).toContain("추가 확인 필요");
  });

  it("uses the agreed refresh and navigation labels on both progress cards", () => {
    const sourceText = JSON.stringify(
      sourceProgressBlocks(
        "idea-1",
        snapshot,
        "https://slack.com/list-card",
      ),
    );
    const listText = JSON.stringify(
      ideaListProgressBlocks(
        "idea-1",
        snapshot,
        "https://slack.com/source-thread",
      ),
    );

    for (const text of [sourceText, listText]) {
      expect(text).toContain("마지막 새로고침");
      expect(text).toContain("최신 정보로 새로고침");
      expect(text).toContain("Notion에서 상세 내용 확인");
      expect(text).toContain("최신 댓글에 💡");
      expect(text).not.toContain("최근 확인");
      expect(text).not.toContain("Notion 상태");
    }
    expect(sourceText).toContain("아이디어 목록 채널에서 확인");
    expect(listText).toContain("원본 대화 보기");
  });

  it("shows Notion content on the idea list summary card before saving", () => {
    const text = JSON.stringify(
      ideaListSummaryBlocks(
        "idea-1",
        summary,
        "https://slack.com/source-thread",
      ),
    );

    expect(text).toContain("로그인 단계를 줄이는 아이디어");
    expect(text).toContain("이탈률이 높아 개선 논의가 시작됨");
    expect(text).toContain("원본 대화 보기");
    expect(text).toContain("Notion 저장");
    expect(text).toContain("최신 댓글에 💡");
  });

  it("renders each proposed change before confirmation", () => {
    const proposal = {
      current: summary,
      changes: [
        { kind: "direction" as const, description: "Google 로그인을 우선 검토", source_message_ts: ["3.000"] },
        { kind: "question" as const, description: "Apple 지원 여부는 미정", source_message_ts: ["4.000"] },
      ],
    };
    const text = JSON.stringify(changeProposalBlocks("idea-1", "proposal-1", proposal));
    expect(text).toContain("Google 로그인을 우선 검토");
    expect(text).toContain("Apple 지원 여부는 미정");
    expect(text).toContain("변경사항 Notion에 반영");
  });
});
