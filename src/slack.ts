import type { App } from "@slack/bolt";
import type { ConversationsRepliesResponse } from "@slack/web-api";

type SlackMessage = NonNullable<ConversationsRepliesResponse["messages"]>[number];

export async function fetchMessageAndThread(
  app: App,
  params: {
    channelId: string;
    messageTs: string;
  },
) {
  const { channelId, messageTs } = params;

  const replies = await app.client.conversations.replies({
    channel: channelId,
    ts: messageTs,
    limit: 100,
  });

  const messages = replies.messages ?? [];
  const root = messages[0];

  if (!root?.ts) {
    throw new Error("Slack message not found");
  }

  const permalink = await app.client.chat.getPermalink({
    channel: channelId,
    message_ts: messageTs,
  });

  return {
    root,
    messages,
    permalink: permalink.permalink,
  };
}

export function formatThreadForAI(messages: SlackMessage[]) {
  return messages
    .map((message, index) => {
      const author = message.user ? `<@${message.user}>` : "unknown";
      const prefix = index === 0 ? "[원문]" : `[댓글 ${index}]`;
      return `${prefix} ${author}: ${message.text ?? ""}`;
    })
    .join("\n\n");
}
