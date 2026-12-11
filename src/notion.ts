import { Client } from "@notionhq/client";
import type {
  BlockObjectRequest,
  CreatePageParameters,
} from "@notionhq/client/build/src/api-endpoints";
import type { IdeaRecord, IdeaStatus } from "./storage/idea-repository";
import type { IdeaChangeProposal } from "./ai";
import { env } from "./config";

const notion = new Client({
  auth: env.NOTION_API_INTEGRATION_TOKEN,
});

const notionPropertyNames = {
  title: "작업",
  status: "상태",
  team: "팀",
  owner: "담당자",
  dueDate: "마감일",
  priority: "중요도",
  slackUrl: "Slack URL",
} as const;

const notionStatusByIdeaStatus: Record<IdeaStatus, string> = {
  suggested: "제안됨",
  needs_review: "검토 필요",
  developing: "진행 중",
  on_hold: "보류",
  rejected: "폐기",
  done: "완료",
};

export type NotionIdeaSnapshot = {
  title: string;
  summary: string;
  problemContext?: string;
  decisions: string[];
  openQuestions: string[];
  latestChanges: string[];
  status: string;
  team?: string;
  owners: string[];
  dueDate?: string;
  priority?: string;
  refreshedAt: string;
  url?: string;
};

type NotionRichText = {
  plain_text?: string;
  text?: { content?: string };
};

type NotionPropertyValue = {
  type?: string;
  title?: NotionRichText[];
  select?: { name?: string } | null;
  status?: { name?: string } | null;
  people?: Array<{ name?: string | null }>;
  date?: { start?: string } | null;
};

type NotionBlockValue = {
  id?: string;
  type?: string;
  heading_2?: { rich_text?: NotionRichText[] };
  paragraph?: { rich_text?: NotionRichText[] };
  bulleted_list_item?: { rich_text?: NotionRichText[] };
};

let cachedStatusPropertyType: "select" | "status" | undefined;

function paragraph(text: string): BlockObjectRequest {
  const parts = text.match(/[\s\S]{1,1900}/g) ?? [""];
  if (parts.length > 100) throw new Error("Notion text is too long for one block");
  return {
    object: "block",
    type: "paragraph",
    paragraph: {
      rich_text: parts.map((content) => ({ type: "text", text: { content } })),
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
  const legacyProblemContext = [raw.background, raw.problem]
    .filter(Boolean)
    .join("\n\n");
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

  const children: BlockObjectRequest[] = [
    heading(`초기 내용 · ${idea.title ?? "제목 없는 아이디어"}`),
    heading("요약"),
    paragraph(raw.summary ?? idea.summary ?? ""),
    heading("문제와 맥락"),
    paragraph(
      raw.problem_context || legacyProblemContext || "명시된 내용 없음",
    ),
  ];

  if (raw.decisions?.length) {
    children.push(
      heading("결정사항"),
      paragraph(bulletList(raw.decisions, "")),
    );
  }

  if (raw.open_questions?.length) {
    children.push(
      heading("추가 확인 필요"),
      paragraph(bulletList(raw.open_questions, "")),
    );
  }

  children.push(
    heading("출처"),
    paragraph(idea.slack_permalink ?? "Slack 링크 없음"),
  );

  const page = await notion.pages.create({
    parent: {
      database_id: env.NOTION_DATABASE_ID,
    },
    properties,
    children,
  });

  return {
    pageId: page.id,
    url: "url" in page ? page.url : undefined,
  };
}

function changeLabel(kind: IdeaChangeProposal["changes"][number]["kind"]) {
  const labels = {
    direction: "방향 변경",
    decision: "결정 변경",
    question: "새 질문",
    context: "맥락 수정",
    other: "기타 변경",
  };
  return labels[kind];
}

export async function appendNotionChange(
  idea: IdeaRecord,
  proposalId: string,
  proposal: IdeaChangeProposal,
) {
  if (!idea.notion_page_id) throw new Error("Notion page has not been created");
  const marker = `최신 내용 · ${proposalId}`;
  const sections = await getPageSections(idea.notion_page_id);
  if (!sections.has(marker)) {
    const current = proposal.current;
    const changes = [...proposal.changes].reverse().map((change) =>
      `[${changeLabel(change.kind)}] ${change.description} (근거 메시지: ${change.source_message_ts.join(", ")})`,
    );
    await notion.blocks.children.append({
      block_id: idea.notion_page_id,
      position: { type: "start" },
      children: [
        heading(marker),
        heading("요약"),
        paragraph(current.summary),
        heading("문제와 맥락"),
        paragraph(current.problem_context ?? "명시된 내용 없음"),
        heading("결정사항"),
        paragraph(bulletList(current.decisions, "없음")),
        heading("추가 확인 필요"),
        paragraph(bulletList(current.open_questions, "없음")),
        heading("변경사항"),
        paragraph(bulletList(changes, "없음")),
      ],
    });
  }
  await notion.pages.update({
    page_id: idea.notion_page_id,
    properties: {
      [notionPropertyNames.title]: {
        title: [{ text: { content: proposal.current.title } }],
      },
    },
  });
}

export async function hasNotionChange(pageId: string, proposalId: string) {
  return (await getPageSections(pageId)).has(`최신 내용 · ${proposalId}`);
}

function propertyRecord(page: unknown) {
  if (!page || typeof page !== "object" || !("properties" in page)) {
    return {} as Record<string, NotionPropertyValue>;
  }

  return (page as { properties: Record<string, NotionPropertyValue> })
    .properties;
}

function selectedName(property: NotionPropertyValue | undefined) {
  return property?.status?.name ?? property?.select?.name;
}

function richTextValue(richText: NotionRichText[] | undefined) {
  return (
    richText
      ?.map((item) => item.plain_text ?? item.text?.content ?? "")
      .join("") ?? ""
  ).trim();
}

function listValues(value: string | undefined) {
  return (value ?? "")
    .split("\n")
    .map((item) => item.replace(/^•\s*/, "").trim())
    .filter(Boolean);
}

async function getPageSections(pageId: string) {
  const sections = new Map<string, string[]>();
  let currentSection: string | undefined;
  let cursor: string | undefined;

  do {
    const response = await notion.blocks.children.list({
      block_id: pageId,
      page_size: 100,
      start_cursor: cursor,
    });

    for (const rawBlock of response.results) {
      const block = rawBlock as NotionBlockValue;
      if (block.type === "heading_2") {
        currentSection = richTextValue(block.heading_2?.rich_text);
        if (sections.has(currentSection)) {
          currentSection = undefined;
        } else {
          sections.set(currentSection, []);
        }
        continue;
      }

      if (!currentSection) continue;
      const text =
        block.type === "paragraph"
          ? richTextValue(block.paragraph?.rich_text)
          : block.type === "bulleted_list_item"
            ? richTextValue(block.bulleted_list_item?.rich_text)
            : "";
      if (text) sections.get(currentSection)?.push(text);
    }

    cursor = response.next_cursor ?? undefined;
  } while (cursor);

  return sections;
}

export async function getNotionIdeaSnapshot(
  idea: Pick<
    IdeaRecord,
    "notion_page_id" | "notion_url" | "title" | "summary" | "raw_json"
  >,
): Promise<NotionIdeaSnapshot> {
  if (!idea.notion_page_id) {
    throw new Error("Notion page has not been created");
  }

  const [page, sections] = await Promise.all([
    notion.pages.retrieve({ page_id: idea.notion_page_id }),
    getPageSections(idea.notion_page_id),
  ]);
  const properties = propertyRecord(page);
  const ownerProperty = properties[notionPropertyNames.owner];
  const raw = idea.raw_json ? JSON.parse(idea.raw_json) : {};
  const summary = sections.get("요약")?.join("\n\n") || raw.summary || idea.summary || "";
  const problemContext =
    sections.get("문제와 맥락")?.join("\n\n") ||
    raw.problem_context ||
    [raw.background, raw.problem].filter(Boolean).join("\n\n") ||
    undefined;
  const decisions = listValues(sections.get("결정사항")?.join("\n"));
  const openQuestions = listValues(
    sections.get("추가 확인 필요")?.join("\n") ||
      sections.get("남은 질문")?.join("\n"),
  );
  const latestChanges = listValues(sections.get("변경사항")?.join("\n"));

  return {
    title:
      richTextValue(properties[notionPropertyNames.title]?.title) ||
      idea.title ||
      "제목 없는 아이디어",
    summary,
    problemContext,
    decisions: sections.has("결정사항") ? decisions.filter((item) => item !== "없음") : raw.decisions ?? [],
    openQuestions: sections.has("추가 확인 필요") || sections.has("남은 질문")
      ? openQuestions.filter((item) => item !== "없음")
      : raw.open_questions ?? [],
    latestChanges,
    status:
      selectedName(properties[notionPropertyNames.status]) ?? "상태 미지정",
    team: selectedName(properties[notionPropertyNames.team]),
    owners:
      ownerProperty?.people
        ?.map((person) => person.name)
        .filter((name): name is string => Boolean(name)) ?? [],
    dueDate: properties[notionPropertyNames.dueDate]?.date?.start,
    priority: selectedName(properties[notionPropertyNames.priority]),
    refreshedAt: new Date().toISOString(),
    url: "url" in page ? page.url : idea.notion_url ?? undefined,
  };
}
