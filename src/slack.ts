import type { App } from "@slack/bolt";
import type { ConversationsRepliesResponse } from "@slack/web-api";

type SlackMessage = NonNullable<ConversationsRepliesResponse["messages"]>[number];

export type DiscussionMessage = { ts: string; user: string; text: string };

export function sortThreadMessages(messages: SlackMessage[]) {
  return [...messages].sort((left, right) =>
    (left.ts ?? "").localeCompare(right.ts ?? ""),
  );
}

export function discussionMessages(messages: SlackMessage[]): DiscussionMessage[] {
  return sortThreadMessages(messages)
    .filter((message) => !message.bot_id && !("subtype" in message && message.subtype === "bot_message"))
    .filter((message): message is SlackMessage & { ts: string } => Boolean(message.ts))
    .map((message) => ({
      ts: message.ts,
      user: message.user ?? "unknown",
      text: (message.text ?? "").trim(),
    }))
    .filter((message) => message.text.length > 0);
}

export function changedDiscussionMessages(
  current: DiscussionMessage[],
  previousJson: string | null,
) {
  const previous = previousJson
    ? (JSON.parse(previousJson) as DiscussionMessage[])
    : [];
  const priorByTs = new Map(previous.map((message) => [message.ts, message]));
  return current.filter((message) => {
    const prior = priorByTs.get(message.ts);
    return !prior || prior.text !== message.text || prior.user !== message.user;
  });
}

export async function fetchMessageAndThread(
  app: App,
  params: {
    channelId: string;
    messageTs: string;
  },
) {
  const { channelId, messageTs } = params;

  const allMessages: SlackMessage[] = [];
  let cursor: string | undefined;

  do {
    const replies = await app.client.conversations.replies({
      channel: channelId,
      ts: messageTs,
      limit: 100,
      cursor,
    });

    allMessages.push(...(replies.messages ?? []));
    cursor = replies.response_metadata?.next_cursor || undefined;
  } while (cursor);

  const messages = sortThreadMessages(allMessages);
  const root =
    messages.find(
      (message) => message.ts && message.ts === message.thread_ts,
    ) ?? messages[0];

  if (!root?.ts) {
    throw new Error("Slack message not found");
  }

  const permalink = await app.client.chat.getPermalink({
    channel: channelId,
    message_ts: root.ts,
  });

  return {
    root,
    messages,
    permalink: permalink.permalink,
  };
}

export function formatThreadForAI(messages: SlackMessage[]) {
  return discussionMessages(messages)
    .map((message, index) => {
      const author = message.user === "unknown" ? "unknown" : `<@${message.user}>`;
      const prefix = index === 0 ? "[원문]" : `[댓글 ${index}]`;
      return `${prefix} ${author}: ${message.text}`;
    })
    .join("\n\n");
}
