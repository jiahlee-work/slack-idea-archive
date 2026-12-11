import "dotenv/config";
import { App } from "@slack/bolt";
import { env } from "./config";
import { startDailyDigest } from "./daily-digest";
import {
  applyIdeaChanges,
  changeIdeaStatus,
  collectIdeaFromThread,
  refreshIdeaFromNotion,
  requestIdeaChanges,
  saveIdeaToNotion,
  type IdeaWorkflowContext,
} from "./idea-workflow";
import { resolveIdeaListChannel, type IdeaListChannel } from "./slack/idea-list-channel";
import { ideaRepository } from "./storage/db";

const app = new App({
  token: env.SLACK_BOT_TOKEN,
  appToken: env.SLACK_APP_TOKEN,
  socketMode: true,
});

let ideaListChannel: IdeaListChannel | undefined;

function getActionValue(body: unknown) {
  return (body as { actions?: Array<{ value?: string }> } | undefined)
    ?.actions?.[0]?.value;
}

function getActionLocation(body: unknown) {
  const value = body as {
    channel?: { id?: string };
    container?: { channel_id?: string; message_ts?: string };
    message?: { ts?: string };
  } | undefined;

  return {
    channelId: value?.channel?.id ?? value?.container?.channel_id,
    messageTs: value?.message?.ts ?? value?.container?.message_ts,
  };
}

function workflowContext(
  input: Pick<IdeaWorkflowContext, "client" | "logger">,
): IdeaWorkflowContext {
  return { ...input, threadClient: app.client, ideaListChannel };
}

app.event("reaction_added", async ({ event, client, logger }) => {
  if (event.reaction !== env.IDEA_REACTION || event.item.type !== "message") return;
  await collectIdeaFromThread(
    workflowContext({ client, logger }),
    event.item.channel,
    event.item.ts,
  );
});

app.action("save_to_notion", async ({ ack, body, client, logger }) => {
  await ack();
  await saveIdeaToNotion(
    workflowContext({ client, logger }),
    getActionValue(body),
    getActionLocation(body),
  );
});

app.action("refresh_notion_content", async ({ ack, body, client, logger }) => {
  await ack();
  await refreshIdeaFromNotion(
    workflowContext({ client, logger }),
    getActionValue(body),
    getActionLocation(body),
  );
});

app.action("request_notion_changes", async ({ ack, body, client, logger }) => {
  await ack();
  await requestIdeaChanges(
    workflowContext({ client, logger }),
    getActionValue(body),
  );
});

app.action("apply_notion_changes", async ({ ack, body, client, logger }) => {
  await ack();
  await applyIdeaChanges(
    workflowContext({ client, logger }),
    getActionValue(body),
  );
});

for (const actionId of ["open_notion", "open_source", "open_idea_list"]) {
  app.action(actionId, async ({ ack }) => {
    await ack();
  });
}

app.action("mark_on_hold", async ({ ack, body, client }) => {
  await ack();
  await changeIdeaStatus(client, getActionValue(body), "on_hold");
});

app.action("mark_rejected", async ({ ack, body, client }) => {
  await ack();
  await changeIdeaStatus(client, getActionValue(body), "rejected");
});

(async () => {
  ideaListChannel = await resolveIdeaListChannel(app.client, {
    mode: env.IDEA_LIST_CHANNEL_MODE,
    channelId: env.IDEA_LIST_CHANNEL_ID,
    channelName: env.IDEA_LIST_CHANNEL_NAME,
  });

  await app.start();

  if (env.DAILY_DIGEST_TIME) {
    let digestChannel = ideaListChannel;
    if (!digestChannel && env.DAILY_DIGEST_CHANNEL_ID) {
      const response = await app.client.conversations.info({
        channel: env.DAILY_DIGEST_CHANNEL_ID,
      });
      if (!response.channel?.id || !response.channel.is_member) {
        throw new Error("Invite the Slack bot to DAILY_DIGEST_CHANNEL_ID before starting the app");
      }
      digestChannel = {
        id: response.channel.id,
        name: response.channel.name,
        isPrivate: Boolean(response.channel.is_private),
      };
    }
    if (!digestChannel) throw new Error("Daily digest channel is not configured");
    startDailyDigest({
      client: app.client,
      repository: ideaRepository,
      destination: digestChannel,
      time: env.DAILY_DIGEST_TIME,
      timeZone: env.DAILY_DIGEST_TIMEZONE,
      logger: console,
    });
  }

  console.log(
    ideaListChannel
      ? `Slack idea automation is running with #${ideaListChannel.name ?? ideaListChannel.id}`
      : "Slack idea automation is running in Socket Mode",
  );
})();
