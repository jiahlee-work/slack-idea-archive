import type { WebClient } from "@slack/web-api";
import { getNotionIdeaSnapshot } from "./notion";
import type { IdeaListChannel } from "./slack/idea-list-channel";
import type { IdeaRepository, IdeaRecord } from "./storage/idea-repository";

const LAST_SENT_DATE = "daily_digest_last_sent_date";

type DigestItem = {
  idea: IdeaRecord;
  snapshot: Awaited<ReturnType<typeof getNotionIdeaSnapshot>>;
};

function localDateParts(date: Date, formatter: Intl.DateTimeFormat) {
  const parts = formatter.formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
  };
}

function isActiveStatus(status: string) {
  return !["완료", "폐기", "rejected", "done"].includes(status.trim().toLowerCase());
}

function digestText(items: DigestItem[], date: string) {
  const counts = new Map<string, number>();
  for (const { snapshot } of items) {
    counts.set(snapshot.status, (counts.get(snapshot.status) ?? 0) + 1);
  }
  const statusSummary = [...counts.entries()]
    .map(([status, count]) => `${status} ${count}`)
    .join(" · ") || "진행 중인 아이디어 없음";
  const lines = items.map(({ idea, snapshot }) => {
    const details = [
      snapshot.team,
      snapshot.owners.length ? snapshot.owners.join(", ") : undefined,
      snapshot.dueDate ? `마감 ${snapshot.dueDate}` : undefined,
    ].filter(Boolean).join(" · ");
    const latestChange = snapshot.latestChanges[0];
    const links = [
      idea.slack_permalink ? `<${idea.slack_permalink}|Slack>` : undefined,
      snapshot.url ? `<${snapshot.url}|Notion>` : undefined,
    ].filter(Boolean).join(" · ");
    return [
      `• *${snapshot.title}* — ${snapshot.status}${details ? ` (${details})` : ""}`,
      latestChange ? `  최근 변경: ${latestChange}` : `  요약: ${snapshot.summary}`,
      links ? `  ${links}` : "",
    ].filter(Boolean).join("\n");
  });
  const header = `*아이디어 진행 현황 · ${date}*\n총 ${items.length}개 · ${statusSummary}`;
  const body = lines.join("\n\n");
  const text = body ? `${header}\n\n${body}` : `${header}\n등록된 진행 중 아이디어가 없습니다.`;
  return text.length > 39000 ? `${text.slice(0, 38980)}\n… 나머지 항목은 Notion에서 확인해 주세요.` : text;
}

async function collectItems(
  repository: IdeaRepository,
  client: WebClient,
  destination: IdeaListChannel,
) {
  const ideas = (await repository.list()).filter((idea) => idea.notion_page_id);
  const items: DigestItem[] = [];
  const channelVisibility = new Map<string, boolean>([[destination.id, true]]);

  for (const idea of ideas) {
    const channelId = idea.slack_channel_id;
    let includeChannel = channelVisibility.get(channelId);
    if (includeChannel === undefined) {
      const { channel } = await client.conversations.info({ channel: channelId });
      includeChannel = channel?.id === channelId && (
        channel.is_private === false || (channel.is_private === true && destination.isPrivate)
      );
      channelVisibility.set(channelId, includeChannel);
    }
    if (!includeChannel) continue;

    const snapshot = await getNotionIdeaSnapshot(idea);
    if (isActiveStatus(snapshot.status)) items.push({ idea, snapshot });
  }
  return items.sort((left, right) => {
    const statusOrder = left.snapshot.status.localeCompare(right.snapshot.status, "ko");
    return statusOrder || left.snapshot.title.localeCompare(right.snapshot.title, "ko");
  });
}

export function startDailyDigest(input: {
  client: WebClient;
  repository: IdeaRepository;
  destination: IdeaListChannel;
  time: string;
  timeZone: string;
  logger: { error: (error: unknown) => void };
}) {
  const { client, repository, destination, time, timeZone, logger } = input;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  let running = false;
  let postedDateAwaitingSave: string | undefined;

  const checkAndSend = async () => {
    if (running) return;
    running = true;
    try {
      const now = localDateParts(new Date(), formatter);
      if (now.time < time) return;

      // Retry saving the date without reposting if Slack already accepted the digest.
      if (postedDateAwaitingSave !== now.date) {
        const lastSentDate = await repository.getSetting(LAST_SENT_DATE);
        if (lastSentDate === now.date) return;

        const items = await collectItems(repository, client, destination);
        await client.chat.postMessage({
          channel: destination.id,
          text: digestText(items, now.date),
          unfurl_links: false,
        });
        postedDateAwaitingSave = now.date;
      }

      await repository.setSetting(LAST_SENT_DATE, now.date);
      postedDateAwaitingSave = undefined;
    } catch (error) {
      logger.error(error);
    } finally {
      running = false;
    }
  };

  void checkAndSend();
  const interval = setInterval(() => void checkAndSend(), 60_000);
  interval.unref?.();
  return () => clearInterval(interval);
}
