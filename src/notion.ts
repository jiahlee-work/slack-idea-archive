import { Client } from "@notionhq/client";
import type {
  BlockObjectRequest,
  CreatePageParameters,
} from "@notionhq/client/build/src/api-endpoints";
import type { IdeaRecord, IdeaStatus } from "./idea-repository";
import { env } from "./config";

const notion = new Client({
  auth: env.NOTION_API_INTEGRATION_TOKEN,
});

const notionPropertyNames = {
  title: "작업",
  status: "상태",
  slackUrl: "Slack URL",
} as const;

const notionStatusByIdeaStatus: Record<IdeaStatus, string> = {
  suggested: "제안됨",
  needs_review: "검토 필요",
  developing: "진행 중",
  on_hold: "보류",
  rejected: "폐기",
  done: "완료",
  notion_created: "제안됨",
};

let cachedStatusPropertyType: "select" | "status" | undefined;

function paragraph(text: string): BlockObjectRequest {
  return {
    object: "block",
    type: "paragraph",
    paragraph: {
      rich_text: [{ type: "text", text: { content: text.slice(0, 1900) } }],
    },
  };
}

function heading(text: string): BlockObjectRequest {
  return {
    object: "block",
    type: "heading_2",
    heading_2: {
      rich_text: [{ type: "text", text: { content: text } }],
    },
  };
}

function bulletList(items: string[] | undefined, fallback: string) {
  return items?.length ? items.map((item) => `• ${item}`).join("\n") : fallback;
}

async function getStatusPropertyValue(status: IdeaStatus) {
  const statusName = notionStatusByIdeaStatus[status] ?? "제안됨";
  const propertyType = await getStatusPropertyType();

  if (propertyType === "status") {
    return {
      status: {
        name: statusName,
      },
    };
  }

  return {
    select: {
      name: statusName,
    },
  };
}

async function getStatusPropertyType() {
  if (cachedStatusPropertyType) return cachedStatusPropertyType;

  try {
    const database = await notion.databases.retrieve({
      database_id: env.NOTION_DATABASE_ID,
    });
    const dataSourceId =
      "data_sources" in database ? database.data_sources[0]?.id : undefined;

    if (dataSourceId) {
      const dataSource = await notion.dataSources.retrieve({
        data_source_id: dataSourceId,
      });
      const statusProperty = dataSource.properties[notionPropertyNames.status];

      if (statusProperty?.type === "status") {
        cachedStatusPropertyType = "status";
        return cachedStatusPropertyType;
      }
    }
  } catch {
    // Older/simple databases can still accept select-style properties.
  }

  cachedStatusPropertyType = "select";
  return cachedStatusPropertyType;
}

export async function createNotionPage(idea: IdeaRecord) {
  const raw = idea.raw_json ? JSON.parse(idea.raw_json) : {};
  const properties: NonNullable<CreatePageParameters["properties"]> = {
    [notionPropertyNames.title]: {
      title: [
        {
          text: {
            content: idea.title ?? "Untitled idea",
          },
        },
      ],
    },
    [notionPropertyNames.status]: await getStatusPropertyValue(idea.status),
  };

  if (idea.slack_permalink) {
    properties[notionPropertyNames.slackUrl] = {
      url: idea.slack_permalink,
    };
  }

  const page = await notion.pages.create({
    parent: {
      database_id: env.NOTION_DATABASE_ID,
    },
    properties,
    children: [
      heading("요약"),
      paragraph(raw.summary ?? idea.summary ?? ""),
      heading("배경"),
      paragraph(raw.background ?? "명시된 배경 없음"),
      heading("해결하려는 문제"),
      paragraph(raw.problem ?? "명시된 문제 없음"),
      heading("제안된 방향"),
      paragraph(raw.proposal ?? "명시된 제안 없음"),
      heading("결정사항"),
      paragraph(bulletList(raw.decisions, "아직 결정된 내용 없음")),
      heading("남은 질문"),
      paragraph(bulletList(raw.open_questions, "없음")),
      heading("출처"),
      paragraph(idea.slack_permalink ?? "Slack 링크 없음"),
    ],
  });

  return {
    pageId: page.id,
    url: "url" in page ? page.url : undefined,
  };
}
