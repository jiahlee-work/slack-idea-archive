import type { WebClient } from "@slack/web-api";
import type { IdeaListChannelMode } from "../config";

export type IdeaListChannel = {
  id: string;
  name?: string;
  isPrivate: boolean;
};

type IdeaListChannelConfig = {
  mode: IdeaListChannelMode;
  channelId?: string;
  channelName: string;
};

export async function resolveIdeaListChannel(
  client: WebClient,
  config: IdeaListChannelConfig,
): Promise<IdeaListChannel | undefined> {
  if (config.mode === "off") return undefined;

  if (config.mode === "existing") {
    if (!config.channelId) {
      throw new Error("IDEA_LIST_CHANNEL_ID is required in existing mode");
    }

    const response = await client.conversations.info({
      channel: config.channelId,
    });

    if (!response.channel?.id) {
      throw new Error("Idea list channel was not found");
    }

    if (!response.channel.is_member) {
      throw new Error(
        "Invite Thread to Task to the idea list channel before starting the app",
      );
    }

    return {
      id: response.channel.id,
      name: response.channel.name,
      isPrivate: Boolean(response.channel.is_private),
    };
  }

  let cursor: string | undefined;
  do {
    const response = await client.conversations.list({
      types: "public_channel",
      exclude_archived: true,
      limit: 200,
      cursor,
    });
    const existing = response.channels?.find(
      (channel) => channel.name === config.channelName,
    );

    if (existing?.id) {
      if (!existing.is_member) {
        throw new Error(
          `#${config.channelName} already exists. Invite Thread to Task to that channel and use existing mode.`,
        );
      }

      return {
        id: existing.id,
        name: existing.name,
        isPrivate: Boolean(existing.is_private),
      };
    }

    cursor = response.response_metadata?.next_cursor || undefined;
  } while (cursor);

  const created = await client.conversations.create({
    name: config.channelName,
    is_private: false,
  });

  if (!created.channel?.id) {
    throw new Error("Failed to create the idea list channel");
  }

  return {
    id: created.channel.id,
    name: created.channel.name,
    isPrivate: false,
  };
}

export async function canMirrorToIdeaListChannel(
  client: WebClient,
  sourceChannelId: string,
  ideaListChannel: IdeaListChannel,
) {
  if (sourceChannelId === ideaListChannel.id) return false;

  const response = await client.conversations.info({
    channel: sourceChannelId,
  });
  const sourceIsPrivate = Boolean(response.channel?.is_private);

  return !sourceIsPrivate || ideaListChannel.isPrivate;
}
