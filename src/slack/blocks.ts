import type { KnownBlock } from "@slack/types";
import type { IdeaChangeProposal, IdeaSummary } from "../ai";
import type { NotionIdeaSnapshot } from "../notion";

function clip(text: string, maxLength = 2800) {
  return text.length > maxLength
    ? `${text.slice(0, maxLength - 1)}…`
    : text;
}

function displayDateTime(value: string | undefined) {
  if (!value) return "미정";

  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(value));
}

function statusEmoji(status: string) {
  switch (status) {
    case "진행 중":
      return "🔵";
    case "완료":
      return "🟢";
    case "보류":
      return "🟠";
    case "폐기":
      return "⚫";
    default:
      return "🟡";
  }
}

function suggestedStatusLabel(status: IdeaSummary["status_suggestion"]) {
  const labels: Record<IdeaSummary["status_suggestion"], string> = {
    suggested: "제안됨",
    needs_review: "검토 필요",
    developing: "진행 중",
    on_hold: "보류",
    rejected: "폐기",
    done: "완료",
  };
  return labels[status];
}

function bulletText(items: string[]) {
  return items.map((item) => `• ${item}`).join("\n");
}

function changeGuide(): KnownBlock {
  return {
    type: "context",
    elements: [{
      type: "mrkdwn",
      text: "Notion 저장 후 논의가 바뀌면 이 카드의 *변경사항 반영*을 누르거나 최신 댓글에 💡을 달아 주세요. 확인 후 기존 기록 위에 새 변경 이력이 추가됩니다.",
    }],
  };
}

function latestChangeBlocks(changes: string[]): KnownBlock[] {
  if (!changes.length) return [];
  return [{
    type: "section",
    text: { type: "mrkdwn", text: clip(`*최신 변경사항*\n${bulletText(changes)}`) },
  }];
}

export function changeProposalBlocks(
  ideaId: string,
  proposalId: string,
  proposal: IdeaChangeProposal,
  options: { offset?: number; includeConfirm?: boolean } = {},
): KnownBlock[] {
  const { offset = 0, includeConfirm = true } = options;
  const blocks: KnownBlock[] = [{
    type: "header",
    text: { type: "plain_text", text: "📝 Notion 변경사항 확인" },
  }];
  proposal.changes.forEach((change, index) => {
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: clip(`*${offset + index + 1}. ${change.description}*\n근거 메시지: ${change.source_message_ts.join(", ")}`) },
    });
  });
  if (includeConfirm) {
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: clip(`*반영 후 최신 내용 · ${proposal.current.title}*`) },
    });
    blocks.push(...contentBlocks({
      summary: proposal.current.summary,
      problemContext: proposal.current.problem_context,
      decisions: proposal.current.decisions,
      openQuestions: proposal.current.open_questions,
    }));
    blocks.push({
      type: "actions",
      elements: [{
        type: "button", text: { type: "plain_text", text: "변경사항 Notion에 반영" },
        style: "primary", action_id: "apply_notion_changes", value: `${ideaId}:${proposalId}`,
      }],
    });
  }
  return blocks;
}

function contentBlocks(content: {
  summary: string;
  problemContext?: string | null;
  decisions: string[];
  openQuestions: string[];
}): KnownBlock[] {
  const blocks: KnownBlock[] = [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: clip(`*요약*\n${content.summary || "요약 없음"}`),
      },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: clip(
          `*문제와 맥락*\n${content.problemContext || "명시된 내용 없음"}`,
        ),
      },
    },
  ];

  if (content.decisions.length) {
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: clip(`*결정사항*\n${bulletText(content.decisions)}`),
      },
    });
  }

  if (content.openQuestions.length) {
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: clip(
          `*추가 확인 필요*\n${bulletText(content.openQuestions)}`,
        ),
      },
    });
  }

  return blocks;
}

type ActionElements = Extract<KnownBlock, { type: "actions" }>["elements"];

function linkButton(
  text: string,
  actionId: string,
  url: string,
  value: string,
): ActionElements[number] {
  return {
    type: "button",
    text: { type: "plain_text", text },
    action_id: actionId,
    url,
    value,
  };
}

export function sourceSummaryBlocks(
  ideaId: string,
  summary: IdeaSummary,
  ideaListPermalink?: string,
): KnownBlock[] {
  const blocks: KnownBlock[] = [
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
        text: clip(`*${summary.title}*\n${summary.summary}`),
      },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: clip(
          `*문제와 맥락*\n${summary.problem_context ?? "명시된 내용 없음"}`,
        ),
      },
    },
    {
      type: "section",
      fields: [
        {
          type: "mrkdwn",
          text: `*상태 제안*\n${suggestedStatusLabel(summary.status_suggestion)}`,
        },
        {
          type: "mrkdwn",
          text: `*실행 항목화 가능 여부*\n${summary.action_ready ? "가능" : "추가 정리 필요"}`,
        },
      ],
    },
  ];

  if (summary.decisions.length) {
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: clip(`*결정사항*\n${bulletText(summary.decisions)}`),
      },
    });
  }

  if (summary.open_questions.length) {
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: clip(
          `*추가 확인 필요*\n${bulletText(summary.open_questions)}`,
        ),
      },
    });
  }

  const elements: ActionElements = [
    {
      type: "button",
      text: { type: "plain_text", text: "Notion 저장" },
      style: "primary",
      action_id: "save_to_notion",
      value: ideaId,
    },
  ];

  if (ideaListPermalink) {
    elements.push(
      linkButton(
        "아이디어 목록 채널에서 확인",
        "open_idea_list",
        ideaListPermalink,
        ideaId,
      ),
    );
  }

  elements.push(
    {
      type: "button",
      text: { type: "plain_text", text: "변경사항 반영" },
      action_id: "request_notion_changes",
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
  );

  blocks.push(changeGuide());
  blocks.push({
    type: "actions",
    block_id: `idea_actions_${ideaId}`,
    elements,
  });
  return blocks;
}

export function ideaListSummaryBlocks(
  ideaId: string,
  summary: IdeaSummary,
  sourcePermalink: string,
): KnownBlock[] {
  const status = suggestedStatusLabel(summary.status_suggestion);

  return [
    {
      type: "header",
      text: { type: "plain_text", text: clip(`💡 ${summary.title}`, 140) },
    },
    ...contentBlocks({
      summary: summary.summary,
      problemContext: summary.problem_context,
      decisions: summary.decisions,
      openQuestions: summary.open_questions,
    }),
    changeGuide(),
    {
      type: "section",
      fields: [
        { type: "mrkdwn", text: `*상태*\n${statusEmoji(status)} ${status}` },
        { type: "mrkdwn", text: "*팀*\n미정" },
        { type: "mrkdwn", text: "*담당자*\n미지정" },
        { type: "mrkdwn", text: "*중요도*\n미정" },
        { type: "mrkdwn", text: "*마감일*\n미정" },
      ],
    },
    {
      type: "actions",
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "Notion 저장" },
          style: "primary",
          action_id: "save_to_notion",
          value: ideaId,
        },
        {
          type: "button", text: { type: "plain_text", text: "변경사항 반영" },
          action_id: "request_notion_changes", value: ideaId,
        },
        linkButton(
          "원본 대화 보기",
          "open_source",
          sourcePermalink,
          ideaId,
        ),
      ],
    },
  ];
}

function refreshedActions(
  ideaId: string,
  notionUrl: string | undefined,
  navigation?: { text: string; actionId: string; url: string },
): ActionElements {
  const elements: ActionElements = [
    {
      type: "button",
      text: { type: "plain_text", text: "최신 정보로 새로고침" },
      style: "primary",
      action_id: "refresh_notion_content",
      value: ideaId,
    },
    {
      type: "button", text: { type: "plain_text", text: "변경사항 반영" },
      action_id: "request_notion_changes", value: ideaId,
    },
  ];

  if (navigation) {
    elements.push(
      linkButton(
        navigation.text,
        navigation.actionId,
        navigation.url,
        ideaId,
      ),
    );
  }

  if (notionUrl) {
    elements.push(
      linkButton(
        "Notion에서 상세 내용 확인",
        "open_notion",
        notionUrl,
        ideaId,
      ),
    );
  }

  return elements;
}

export function sourceProgressBlocks(
  ideaId: string,
  snapshot: NotionIdeaSnapshot,
  ideaListPermalink?: string,
): KnownBlock[] {
  const owners = snapshot.owners.length
    ? snapshot.owners.join(", ")
    : "미지정";
  const navigation = ideaListPermalink
    ? {
        text: "아이디어 목록 채널에서 확인",
        actionId: "open_idea_list",
        url: ideaListPermalink,
      }
    : undefined;

  return [
    {
      type: "header",
      text: { type: "plain_text", text: "📌 아이디어 진행상황" },
    },
    ...latestChangeBlocks(snapshot.latestChanges),
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: clip(`*${snapshot.title}*\n${snapshot.summary}`),
      },
    },
    changeGuide(),
    {
      type: "section",
      fields: [
        {
          type: "mrkdwn",
          text: `*상태*\n${statusEmoji(snapshot.status)} ${snapshot.status}`,
        },
        { type: "mrkdwn", text: `*담당자*\n${owners}` },
        {
          type: "mrkdwn",
          text: `*마감일*\n${snapshot.dueDate ?? "미정"}`,
        },
        {
          type: "mrkdwn",
          text: `*마지막 새로고침*\n${displayDateTime(snapshot.refreshedAt)}`,
        },
      ],
    },
    {
      type: "actions",
      elements: refreshedActions(ideaId, snapshot.url, navigation),
    },
  ];
}

export function ideaListProgressBlocks(
  ideaId: string,
  snapshot: NotionIdeaSnapshot,
  sourcePermalink: string,
): KnownBlock[] {
  const owners = snapshot.owners.length
    ? snapshot.owners.join(", ")
    : "미지정";

  return [
    {
      type: "header",
      text: { type: "plain_text", text: clip(`💡 ${snapshot.title}`, 140) },
    },
    ...latestChangeBlocks(snapshot.latestChanges),
    ...contentBlocks({
      summary: snapshot.summary,
      problemContext: snapshot.problemContext,
      decisions: snapshot.decisions,
      openQuestions: snapshot.openQuestions,
    }),
    changeGuide(),
    {
      type: "section",
      fields: [
        {
          type: "mrkdwn",
          text: `*상태*\n${statusEmoji(snapshot.status)} ${snapshot.status}`,
        },
        { type: "mrkdwn", text: `*팀*\n${snapshot.team ?? "미정"}` },
        { type: "mrkdwn", text: `*담당자*\n${owners}` },
        {
          type: "mrkdwn",
          text: `*중요도*\n${snapshot.priority ?? "미정"}`,
        },
        {
          type: "mrkdwn",
          text: `*마감일*\n${snapshot.dueDate ?? "미정"}`,
        },
        {
          type: "mrkdwn",
          text: `*마지막 새로고침*\n${displayDateTime(snapshot.refreshedAt)}`,
        },
      ],
    },
    {
      type: "actions",
      elements: refreshedActions(ideaId, snapshot.url, {
        text: "원본 대화 보기",
        actionId: "open_source",
        url: sourcePermalink,
      }),
    },
  ];
}
