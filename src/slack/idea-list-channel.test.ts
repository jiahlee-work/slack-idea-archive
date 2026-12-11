import { describe, expect, it, vi } from "vitest";
import { resolveIdeaListChannel } from "./idea-list-channel";

describe("resolveIdeaListChannel", () => {
  it("does nothing when the optional feature is disabled", async () => {
    const client = {
      conversations: {
        info: vi.fn(),
        list: vi.fn(),
        create: vi.fn(),
      },
    };

    await expect(
      resolveIdeaListChannel(client as never, {
        mode: "off",
        channelName: "idea-list",
      }),
    ).resolves.toBeUndefined();
    expect(client.conversations.create).not.toHaveBeenCalled();
  });

  it("uses an explicitly selected existing channel", async () => {
    const client = {
      conversations: {
        info: vi.fn().mockResolvedValue({
          channel: {
            id: "C-LIST",
            name: "idea-list",
            is_private: false,
            is_member: true,
          },
        }),
      },
    };

    await expect(
      resolveIdeaListChannel(client as never, {
        mode: "existing",
        channelId: "C-LIST",
        channelName: "idea-list",
      }),
    ).resolves.toEqual({
      id: "C-LIST",
      name: "idea-list",
      isPrivate: false,
    });
  });

  it("requires the app to be invited to an existing channel", async () => {
    const client = {
      conversations: {
        info: vi.fn().mockResolvedValue({
          channel: {
            id: "C-LIST",
            name: "idea-list",
            is_private: false,
            is_member: false,
          },
        }),
      },
    };

    await expect(
      resolveIdeaListChannel(client as never, {
        mode: "existing",
        channelId: "C-LIST",
        channelName: "idea-list",
      }),
    ).rejects.toThrow("Invite Thread to Task");
  });

  it("creates a public idea list channel when requested", async () => {
    const client = {
      conversations: {
        list: vi.fn().mockResolvedValue({ channels: [] }),
        create: vi.fn().mockResolvedValue({
          channel: { id: "C-NEW", name: "idea-list" },
        }),
      },
    };

    await expect(
      resolveIdeaListChannel(client as never, {
        mode: "create",
        channelName: "idea-list",
      }),
    ).resolves.toEqual({
      id: "C-NEW",
      name: "idea-list",
      isPrivate: false,
    });
    expect(client.conversations.create).toHaveBeenCalledWith({
      name: "idea-list",
      is_private: false,
    });
  });
});
