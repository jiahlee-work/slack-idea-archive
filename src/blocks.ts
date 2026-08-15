import type { KnownBlock } from "@slack/types";
import type { IdeaSummary } from "./ai";

export function ideaSummaryBlocks(
  ideaId: string,
  summary: IdeaSummary,
): KnownBlock[] {
  const openQuestions =
    summary.open_questions.length > 0
      ? summary.open_questions.map((question) => `• ${question}`).join("\n")
      : "없음";

  const decisions =
    summary.decisions.length > 0
      ? summary.decisions.map((decision) => `• ${decision}`).join("\n")
      : "아직 결정된 내용 없음";

  return [
    {
      type: "header",
      text: {
        type: "plain_text",
        text: "💡 기획 아이디어가 정리되었습니다",
      },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*${summary.title}*\n${summary.summary}`,
      },
    },
    {
      type: "section",
      fields: [
        {
          type: "mrkdwn",
          text: `*상태 제안*\n${summary.status_suggestion}`,
        },
        {
          type: "mrkdwn",
          text: `*실행 항목화 가능 여부*\n${
            summary.action_ready ? "가능" : "추가 정리 필요"
          }`,
        },
      ],
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*결정사항*\n${decisions}\n\n*남은 질문*\n${openQuestions}`,
      },
    },
    {
      type: "actions",
      block_id: `idea_actions_${ideaId}`,
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "Notion 저장" },
          style: "primary",
          action_id: "save_to_notion",
          value: ideaId,
        },
        {
          type: "button",
          text: { type: "plain_text", text: "보류" },
          action_id: "mark_on_hold",
          value: ideaId,
        },
        {
          type: "button",
          text: { type: "plain_text", text: "폐기" },
          style: "danger",
          action_id: "mark_rejected",
          value: ideaId,
        },
      ],
    },
  ];
}
