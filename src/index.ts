import "dotenv/config";
import { App } from "@slack/bolt";
import crypto from "node:crypto";
import { env } from "./config";
import { ideaRepository, type IdeaRecord } from "./db";
import { changedDiscussionMessages, discussionMessages, fetchMessageAndThread, formatThreadForAI } from "./slack";
import { ideaSummarizer, type IdeaChangeProposal, type IdeaSummary } from "./ai";
import {
  ideaListProgressBlocks,
  ideaListSummaryBlocks,
  changeProposalBlocks,
  sourceProgressBlocks,
  sourceSummaryBlocks,
} from "./blocks";
import { appendNotionChange, createNotionPage, getNotionIdeaSnapshot, hasNotionChange, type NotionIdeaSnapshot } from "./notion";
import {
  canMirrorToIdeaListChannel,
  resolveIdeaListChannel,
  type IdeaListChannel,
} from "./idea-list-channel";

const app = new App({
  token: env.SLACK_BOT_TOKEN,
  appToken: env.SLACK_APP_TOKEN,
  socketMode: true,
});

let ideaListChannel: IdeaListChannel | undefined;

type PendingChange = {
  proposal: IdeaChangeProposal;
  threadJson: string;
  notionFingerprint: string;
};

function notionFingerprint(snapshot: NotionIdeaSnapshot) {
  return JSON.stringify({
    title: snapshot.title,
    summary: snapshot.summary,
    problemContext: snapshot.problemContext,
    decisions: snapshot.decisions,
    openQuestions: snapshot.openQuestions,
    latestChanges: snapshot.latestChanges,
  });
}

async function proposeThreadChanges(client: typeof app.client, idea: IdeaRecord) {
  if (!idea.notion_page_id) {
    await client.chat.postMessage({
      channel: idea.slack_channel_id,
      thread_ts: idea.slack_thread_ts,
      text: "먼저 아이디어 카드에서 Notion 저장을 눌러 주세요.",
    });
    return;
  }
  if (idea.pending_change_state === "applying") {
    await client.chat.postMessage({
      channel: idea.slack_channel_id,
      thread_ts: idea.slack_thread_ts,
      text: "이전 변경사항을 반영 중입니다. 잠시 후 다시 시도해 주세요.",
    });
    return;
  }

  const { messages } = await fetchMessageAndThread(app, {
    channelId: idea.slack_channel_id,
    messageTs: idea.slack_thread_ts,
  });
  const fullThread = discussionMessages(messages);
  const changedMessages = changedDiscussionMessages(fullThread, idea.synced_thread_json);
  if (!changedMessages.length) {
    await client.chat.postMessage({
      channel: idea.slack_channel_id,
      thread_ts: idea.slack_thread_ts,
      text: "마지막 반영 이후 새로 추가되거나 수정된 대화가 없습니다.",
    });
    return;
  }

  const currentNotion = await getNotionIdeaSnapshot(idea);
  const proposal = await ideaSummarizer.proposeChanges({
    fullThread,
    changedMessages,
    currentNotion,
  });
  const threadJson = JSON.stringify(fullThread);
  if (!proposal.changes.length) {
    await client.chat.postMessage({
      channel: idea.slack_channel_id,
      thread_ts: idea.slack_thread_ts,
      text: "새 대화를 확인했습니다. 기록할 만한 내용 변경은 없습니다.",
    });
    return;
  }

  const proposalId = crypto.randomUUID();
  const pending: PendingChange = {
    proposal,
    threadJson,
    notionFingerprint: notionFingerprint(currentNotion),
  };
  await ideaRepository.update(idea.id, {
    pending_change_id: proposalId,
    pending_change_json: JSON.stringify(pending),
    pending_change_state: "pending",
    pending_change_started_at: null,
  });
  const pageSize = 35;
  for (let offset = 0; offset < proposal.changes.length; offset += pageSize) {
    const lastPage = offset + pageSize >= proposal.changes.length;
    await client.chat.postMessage({
      channel: idea.slack_channel_id,
      thread_ts: idea.slack_thread_ts,
      text: `${proposal.changes.length}개의 변경사항을 확인해 주세요. (${Math.floor(offset / pageSize) + 1}/${Math.ceil(proposal.changes.length / pageSize)})`,
      blocks: changeProposalBlocks(idea.id, proposalId, {
        ...proposal,
        changes: proposal.changes.slice(offset, offset + pageSize),
      }, { offset, includeConfirm: lastPage }),
    });
  }
}

function getActionValue(body: unknown) {
  const value = (body as { actions?: Array<{ value?: string }> }).actions?.[0]
    ?.value;
  if (!value) throw new Error("Action value is missing");
  return value;
}

function getActionLocation(body: unknown) {
  const value = body as {
    channel?: { id?: string };
    container?: { channel_id?: string; message_ts?: string };
    message?: { ts?: string };
  };

  return {
    channelId: value.channel?.id ?? value.container?.channel_id,
    messageTs: value.message?.ts ?? value.container?.message_ts,
  };
}

async function postActionError(
  client: typeof app.client,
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

async function publishInitialCards(
  client: typeof app.client,
  idea: IdeaRecord,
  summary: IdeaSummary,
) {
  const sourceMessage = await client.chat.postMessage({
    channel: idea.slack_channel_id,
    thread_ts: idea.slack_thread_ts,
    text: `기획 아이디어가 정리되었습니다: ${summary.title}`,
    blocks: sourceSummaryBlocks(idea.id, summary),
  });
  const sourceCardTs = sourceMessage.ts;

  if (sourceCardTs) {
    await ideaRepository.update(idea.id, { source_card_ts: sourceCardTs });
  }

  if (!ideaListChannel) return;
  const canMirror = await canMirrorToIdeaListChannel(
    client,
    idea.slack_channel_id,
    ideaListChannel,
  );
  if (!canMirror) return;

  const listMessage = await client.chat.postMessage({
    channel: ideaListChannel.id,
    text: `새 아이디어가 정리되었습니다: ${summary.title}`,
    blocks: ideaListSummaryBlocks(
      idea.id,
      summary,
      idea.slack_permalink ?? "https://slack.com",
    ),
  });

  if (!listMessage.ts) return;
  const permalinkResponse = await client.chat.getPermalink({
    channel: ideaListChannel.id,
    message_ts: listMessage.ts,
  });
  const ideaListPermalink = permalinkResponse.permalink;

  await ideaRepository.update(idea.id, {
    idea_list_channel_id: ideaListChannel.id,
    idea_list_card_ts: listMessage.ts,
    idea_list_permalink: ideaListPermalink,
  });

  if (sourceCardTs && ideaListPermalink) {
    await client.chat.update({
      channel: idea.slack_channel_id,
      ts: sourceCardTs,
      text: `기획 아이디어가 정리되었습니다: ${summary.title}`,
      blocks: sourceSummaryBlocks(idea.id, summary, ideaListPermalink),
    });
  }
}

async function syncProgressCards(
  client: typeof app.client,
  idea: IdeaRecord,
  body?: unknown,
) {
  const snapshot = await getNotionIdeaSnapshot(idea);
  const actionLocation: { channelId?: string; messageTs?: string } = body
    ? getActionLocation(body)
    : {};

  let sourceCardTs = idea.source_card_ts ?? undefined;
  let listChannelId = idea.idea_list_channel_id ?? undefined;
  let listCardTs = idea.idea_list_card_ts ?? undefined;
  let listPermalink = idea.idea_list_permalink ?? undefined;

  if (
    !sourceCardTs &&
    actionLocation.channelId === idea.slack_channel_id &&
    actionLocation.messageTs
  ) {
    sourceCardTs = actionLocation.messageTs;
  }

  if (ideaListChannel) {
    if (listChannelId !== ideaListChannel.id) {
      listChannelId = ideaListChannel.id;
      listCardTs = undefined;
      listPermalink = undefined;
    }

    if (
      !listCardTs &&
      actionLocation.channelId === ideaListChannel.id &&
      actionLocation.messageTs
    ) {
      listCardTs = actionLocation.messageTs;
    }

    const canMirror =
      Boolean(listCardTs) ||
      (await canMirrorToIdeaListChannel(
        client,
        idea.slack_channel_id,
        ideaListChannel,
      ));

    if (canMirror && !listCardTs) {
      const listMessage = await client.chat.postMessage({
        channel: ideaListChannel.id,
        text: `아이디어의 현재 상태: ${snapshot.title} · ${snapshot.status}`,
        blocks: ideaListProgressBlocks(
          idea.id,
          snapshot,
          idea.slack_permalink ?? "https://slack.com",
        ),
      });
      listCardTs = listMessage.ts;
    }

    if (canMirror && listCardTs && !listPermalink) {
      const permalinkResponse = await client.chat.getPermalink({
        channel: ideaListChannel.id,
        message_ts: listCardTs,
      });
      listPermalink = permalinkResponse.permalink;
    }
  }

  if (!sourceCardTs) {
    const sourceMessage = await client.chat.postMessage({
      channel: idea.slack_channel_id,
      thread_ts: idea.slack_thread_ts,
      text: `아이디어의 현재 상태: ${snapshot.title} · ${snapshot.status}`,
      blocks: sourceProgressBlocks(idea.id, snapshot, listPermalink),
    });
    sourceCardTs = sourceMessage.ts;
  }

  await ideaRepository.update(idea.id, {
    source_card_ts: sourceCardTs,
    idea_list_channel_id: listCardTs ? listChannelId : undefined,
    idea_list_card_ts: listCardTs,
    idea_list_permalink: listPermalink,
  });

  const updates: Array<Promise<unknown>> = [];
  if (sourceCardTs) {
    updates.push(
      client.chat.update({
        channel: idea.slack_channel_id,
        ts: sourceCardTs,
        text: `아이디어의 현재 상태: ${snapshot.title} · ${snapshot.status}`,
        blocks: sourceProgressBlocks(idea.id, snapshot, listPermalink),
      }),
    );
  }

  if (listChannelId && listCardTs) {
    updates.push(
      client.chat.update({
        channel: listChannelId,
        ts: listCardTs,
        text: `아이디어의 현재 상태: ${snapshot.title} · ${snapshot.status}`,
        blocks: ideaListProgressBlocks(
          idea.id,
          snapshot,
          idea.slack_permalink ?? "https://slack.com",
        ),
      }),
    );
  }

  await Promise.all(updates);
  await ideaRepository.update(idea.id, {
    last_refreshed_at: snapshot.refreshedAt,
  });
}

app.event("reaction_added", async ({ event, client, logger }) => {
  try {
    if (event.reaction !== env.IDEA_REACTION) return;
    if (event.item.type !== "message") return;

    const channelId = event.item.channel;
    const reactedMessageTs = event.item.ts;
    const { root, messages, permalink } = await fetchMessageAndThread(app, {
      channelId,
      messageTs: reactedMessageTs,
    });

    const threadTs = root.thread_ts ?? root.ts;
    if (!threadTs || !root.ts) {
      throw new Error("Slack thread timestamp is missing");
    }

    const existing = await ideaRepository.getBySlackThread(
      channelId,
      threadTs,
    );
    if (existing) {
      if (!discussionMessages(messages).some((message) => message.ts === reactedMessageTs)) return;
      await proposeThreadChanges(client, existing);
      return;
    }

    const summary = await ideaSummarizer.summarizeIdea(
      formatThreadForAI(messages),
    );
    const ideaId = crypto.randomUUID();

    await ideaRepository.insert({
      id: ideaId,
      channelId,
      messageTs: root.ts,
      threadTs,
      permalink,
      authorId: root.user,
      title: summary.title,
      summary: summary.summary,
      status: summary.status_suggestion,
      rawJson: JSON.stringify(summary),
      syncedThreadJson: JSON.stringify(discussionMessages(messages)),
    });

    const idea = await ideaRepository.getById(ideaId);
    if (!idea) throw new Error("Inserted idea was not found");
    await publishInitialCards(client, idea, summary);
  } catch (error) {
    logger.error(error);
  }
});

app.action("save_to_notion", async ({ ack, body, client, logger }) => {
  await ack();
  let ideaId: string | undefined;

  try {
    ideaId = getActionValue(body);
    let idea = await ideaRepository.getById(ideaId);
    if (!idea) throw new Error("Idea not found");

    if (!idea.notion_page_id) {
      const notionPage = await createNotionPage(idea);
      await ideaRepository.update(idea.id, {
        notion_page_id: notionPage.pageId,
        notion_url: notionPage.url,
      });
      idea = {
        ...idea,
        notion_page_id: notionPage.pageId,
        notion_url: notionPage.url ?? null,
      };
    }

    await syncProgressCards(client, idea, body);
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

app.action("refresh_notion_content", async ({
  ack,
  body,
  client,
  logger,
}) => {
  await ack();
  let ideaId: string | undefined;

  try {
    ideaId = getActionValue(body);
    const idea = await ideaRepository.getById(ideaId);
    if (!idea) throw new Error("Idea not found");
    if (!idea.notion_page_id) throw new Error("Notion page has not been created");
    await syncProgressCards(client, idea, body);
  } catch (error) {
    logger.error(error);
    await postActionError(
      client,
      ideaId,
      undefined,
      undefined,
      `최신 정보 새로고침에 실패했습니다: ${(error as Error).message}`,
    );
  }
});

app.action("request_notion_changes", async ({ ack, body, client, logger }) => {
  await ack();
  let ideaId: string | undefined;
  try {
    ideaId = getActionValue(body);
    const idea = await ideaRepository.getById(ideaId);
    if (!idea) throw new Error("Idea not found");
    await proposeThreadChanges(client, idea);
  } catch (error) {
    logger.error(error);
    await postActionError(client, ideaId, undefined, undefined,
      `변경사항 확인에 실패했습니다: ${(error as Error).message}`);
  }
});

app.action("apply_notion_changes", async ({ ack, body, client, logger }) => {
  await ack();
  const [ideaId, proposalId] = getActionValue(body).split(":");
  let notionSaved = false;
  let progressSaved = false;
  try {
    let idea = await ideaRepository.getById(ideaId);
    if (!idea || !idea.notion_page_id) throw new Error("Notion에 저장된 아이디어가 없습니다");
    if (idea.pending_change_id !== proposalId || !idea.pending_change_json) {
      await postActionError(client, ideaId, undefined, undefined,
        "이 변경사항 제안은 더 이상 최신 버전이 아닙니다. 최신 댓글에 💡을 달거나 카드의 변경사항 반영을 눌러 주세요.");
      return;
    }
    if (!await ideaRepository.claimPendingChange(ideaId, proposalId)) {
      await postActionError(client, ideaId, undefined, undefined,
        "이 변경사항은 이미 처리 중이거나 반영되었습니다.");
      return;
    }
    idea = await ideaRepository.getById(ideaId);
    if (!idea?.pending_change_json || !idea.notion_page_id) throw new Error("변경사항 제안을 찾을 수 없습니다");
    const pending = JSON.parse(idea.pending_change_json) as PendingChange;
    const alreadyAppended = await hasNotionChange(idea.notion_page_id, proposalId);
    if (!alreadyAppended) {
      const { messages } = await fetchMessageAndThread(app, {
        channelId: idea.slack_channel_id,
        messageTs: idea.slack_thread_ts,
      });
      if (JSON.stringify(discussionMessages(messages)) !== pending.threadJson) {
        await ideaRepository.update(idea.id, {
          pending_change_id: null, pending_change_json: null,
          pending_change_state: null, pending_change_started_at: null,
        });
        await postActionError(client, ideaId, undefined, undefined,
          "제안 이후 대화가 바뀌었습니다. 최신 댓글에 💡을 달거나 카드의 변경사항 반영을 눌러 다시 확인해 주세요.");
        return;
      }
      const currentNotion = await getNotionIdeaSnapshot(idea);
      if (notionFingerprint(currentNotion) !== pending.notionFingerprint) {
        await ideaRepository.update(idea.id, {
          pending_change_id: null, pending_change_json: null,
          pending_change_state: null, pending_change_started_at: null,
        });
        await postActionError(client, ideaId, undefined, undefined,
          "Notion 내용이 제안 이후 바뀌었습니다. 변경사항을 다시 확인해 주세요.");
        return;
      }
    }

    await appendNotionChange(idea, proposalId, pending.proposal);
    notionSaved = true;
    await ideaRepository.update(idea.id, {
      synced_thread_json: pending.threadJson,
      pending_change_id: null, pending_change_json: null,
      pending_change_state: null, pending_change_started_at: null,
    });
    progressSaved = true;
    await syncProgressCards(client, idea);
    await client.chat.postMessage({
      channel: idea.slack_channel_id,
      thread_ts: idea.slack_thread_ts,
      text: `${pending.proposal.changes.length}개의 변경사항을 Notion과 두 카드에 반영했습니다. 기존 기록은 그대로 보존됩니다.`,
    });
  } catch (error) {
    logger.error(error);
    if (ideaId && proposalId) {
      const current = await ideaRepository.getById(ideaId);
      if (current?.pending_change_id === proposalId) {
        await ideaRepository.update(ideaId, {
          pending_change_state: "pending", pending_change_started_at: null,
        });
      }
    }
    await postActionError(client, ideaId, undefined, undefined,
      progressSaved
        ? `변경사항은 Notion에 기록됐지만 Slack 카드 갱신에 실패했습니다. 카드의 최신 정보로 새로고침을 눌러 주세요. (${(error as Error).message})`
        : notionSaved
          ? `변경사항은 Notion에 기록됐지만 반영 완료 처리가 실패했습니다. 같은 확인 버튼을 다시 눌러 주세요. (${(error as Error).message})`
          : `변경사항 반영에 실패했습니다: ${(error as Error).message}`);
  }
});

for (const actionId of ["open_notion", "open_source", "open_idea_list"]) {
  app.action(actionId, async ({ ack }) => {
    await ack();
  });
}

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
  ideaListChannel = await resolveIdeaListChannel(app.client, {
    mode: env.IDEA_LIST_CHANNEL_MODE,
    channelId: env.IDEA_LIST_CHANNEL_ID,
    channelName: env.IDEA_LIST_CHANNEL_NAME,
  });

  await app.start();
  console.log(
    ideaListChannel
      ? `Slack idea automation is running with #${ideaListChannel.name ?? ideaListChannel.id}`
      : "Slack idea automation is running in Socket Mode",
  );
})();
