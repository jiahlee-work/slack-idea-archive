import "dotenv/config";
import { App } from "@slack/bolt";
import crypto from "node:crypto";
import { env } from "./config";
import { ideaRepository } from "./db";
import { fetchMessageAndThread, formatThreadForAI } from "./slack";
import { ideaSummarizer } from "./ai";
import { ideaSummaryBlocks } from "./blocks";
import { createNotionPage } from "./notion";

const app = new App({
  token: env.SLACK_BOT_TOKEN,
  appToken: env.SLACK_APP_TOKEN,
  socketMode: true,
});

function getActionValue(body: unknown) {
  const value = (body as { actions?: Array<{ value?: string }> }).actions?.[0]
    ?.value;
  if (!value) throw new Error("Action value is missing");
  return value;
}

async function postActionError(
  client: Parameters<Parameters<typeof app.action>[1]>[0]["client"],
  ideaId: string | undefined,
  fallbackChannelId: string | undefined,
  fallbackThreadTs: string | undefined,
  message: string,
) {
  const idea = ideaId ? await ideaRepository.getById(ideaId) : undefined;
  const channel = idea?.slack_channel_id ?? fallbackChannelId;
  const threadTs = idea?.slack_thread_ts ?? fallbackThreadTs;

  if (!channel || !threadTs) return;

  await client.chat.postMessage({
    channel,
    thread_ts: threadTs,
    text: message,
  });
}

app.event("reaction_added", async ({ event, client, logger }) => {
  try {
    if (event.reaction !== env.IDEA_REACTION) return;
    if (event.item.type !== "message") return;

    const channelId = event.item.channel;
    const messageTs = event.item.ts;

    const existing = await ideaRepository.getBySlackMessage(
      channelId,
      messageTs,
    );
    if (existing) {
      await client.chat.postMessage({
        channel: channelId,
        thread_ts: existing.slack_thread_ts,
        text: `이미 정리된 아이디어입니다: ${existing.title ?? existing.id}`,
      });
      return;
    }

    const { root, messages, permalink } = await fetchMessageAndThread(app, {
      channelId,
      messageTs,
    });

    const threadText = formatThreadForAI(messages);
    const summary = await ideaSummarizer.summarizeIdea(threadText);
    const ideaId = crypto.randomUUID();
    const threadTs = root.thread_ts ?? root.ts;

    if (!threadTs) {
      throw new Error("Slack thread timestamp is missing");
    }

    await ideaRepository.insert({
      id: ideaId,
      channelId,
      messageTs,
      threadTs,
      permalink,
      authorId: root.user,
      title: summary.title,
      summary: summary.summary,
      status: summary.status_suggestion,
      rawJson: JSON.stringify(summary),
    });

    await client.chat.postMessage({
      channel: channelId,
      thread_ts: threadTs,
      text: `기획 아이디어가 정리되었습니다: ${summary.title}`,
      blocks: ideaSummaryBlocks(ideaId, summary),
    });
  } catch (error) {
    logger.error(error);
  }
});

app.action("save_to_notion", async ({ ack, body, client, logger }) => {
  await ack();
  let ideaId: string | undefined;

  try {
    ideaId = getActionValue(body);
    const idea = await ideaRepository.getById(ideaId);
    if (!idea) throw new Error("Idea not found");

    if (idea.notion_url) {
      await client.chat.postMessage({
        channel: idea.slack_channel_id,
        thread_ts: idea.slack_thread_ts,
        text: `이미 Notion에 저장되어 있습니다: ${idea.notion_url}`,
      });
      return;
    }

    const notionPage = await createNotionPage(idea);

    await ideaRepository.update(idea.id, {
      status: "notion_created",
      notion_page_id: notionPage.pageId,
      notion_url: notionPage.url,
    });

    await client.chat.postMessage({
      channel: idea.slack_channel_id,
      thread_ts: idea.slack_thread_ts,
      text: `Notion 문서로 저장했습니다: ${notionPage.url}`,
    });
  } catch (error) {
    logger.error(error);
    await postActionError(
      client,
      ideaId,
      undefined,
      undefined,
      `Notion 저장에 실패했습니다: ${(error as Error).message}`,
    );
  }
});

app.action("mark_on_hold", async ({ ack, body, client }) => {
  await ack();

  const ideaId = getActionValue(body);
  const idea = await ideaRepository.getById(ideaId);
  if (!idea) return;

  await ideaRepository.update(idea.id, { status: "on_hold" });

  await client.chat.postMessage({
    channel: idea.slack_channel_id,
    thread_ts: idea.slack_thread_ts,
    text: "아이디어 상태를 보류로 변경했습니다.",
  });
});

app.action("mark_rejected", async ({ ack, body, client }) => {
  await ack();

  const ideaId = getActionValue(body);
  const idea = await ideaRepository.getById(ideaId);
  if (!idea) return;

  await ideaRepository.update(idea.id, { status: "rejected" });

  await client.chat.postMessage({
    channel: idea.slack_channel_id,
    thread_ts: idea.slack_thread_ts,
    text: "아이디어 상태를 폐기로 변경했습니다.",
  });
});

(async () => {
  await app.start();
  console.log("Slack idea automation is running in Socket Mode");
})();
