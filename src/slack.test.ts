import type { App } from "@slack/bolt";
import { describe, expect, it, vi } from "vitest";
import {
  changedDiscussionMessages,
  discussionMessages,
  fetchMessageAndThread,
  formatThreadForAI,
  sortThreadMessages,
} from "./slack";

describe("Slack thread formatting", () => {
  it("sorts the root and replies chronologically before formatting", () => {
    const messages = [
      { ts: "3.000", thread_ts: "1.000", user: "U3", text: "마지막 의견" },
      { ts: "1.000", user: "U1", text: "아이디어 원문" },
      { ts: "2.000", thread_ts: "1.000", user: "U2", text: "첫 의견" },
    ];

    expect(formatThreadForAI(messages)).toBe(
      [
        "[원문] <@U1>: 아이디어 원문",
        "[댓글 1] <@U2>: 첫 의견",
        "[댓글 2] <@U3>: 마지막 의견",
      ].join("\n\n"),
    );
  });

  it("does not mutate the Slack response array while sorting", () => {
    const messages = [
      { ts: "2.000", text: "두 번째" },
      { ts: "1.000", text: "첫 번째" },
    ];

    const sorted = sortThreadMessages(messages);

    expect(sorted.map((message) => message.ts)).toEqual(["1.000", "2.000"]);
    expect(messages.map((message) => message.ts)).toEqual(["2.000", "1.000"]);
  });

  it("detects new and edited human discussion while excluding bot cards", () => {
    const current = discussionMessages([
      { ts: "1.000", user: "U1", text: "기존 아이디어" },
      { ts: "2.000", user: "U2", text: "새 방향으로 변경" },
      { ts: "3.000", user: "U3", text: "새로운 질문" },
      { ts: "4.000", bot_id: "B1", text: "아이디어 카드" },
    ]);
    const previous = JSON.stringify([
      { ts: "1.000", user: "U1", text: "기존 아이디어" },
      { ts: "2.000", user: "U2", text: "옛 방향" },
    ]);

    expect(changedDiscussionMessages(current, previous).map((message) => message.ts))
      .toEqual(["2.000", "3.000"]);
    expect(current.map((message) => message.ts)).not.toContain("4.000");
  });

  it("resolves a reaction on a reply to the complete parent thread", async () => {
    const replies = vi
      .fn()
      .mockResolvedValueOnce({
        messages: [
          {
            ts: "2.000",
            thread_ts: "1.000",
            user: "U2",
            text: "첫 의견",
          },
        ],
        response_metadata: { next_cursor: "next" },
      })
      .mockResolvedValueOnce({
        messages: [
          {
            ts: "1.000",
            thread_ts: "1.000",
            user: "U1",
            text: "아이디어 원문",
          },
          {
            ts: "3.000",
            thread_ts: "1.000",
            user: "U3",
            text: "마지막 의견",
          },
        ],
        response_metadata: {},
      });
    const getPermalink = vi.fn().mockResolvedValue({
      permalink: "https://workspace.slack.com/archives/C123/p1000",
    });
    const app = {
      client: {
        conversations: { replies },
        chat: { getPermalink },
      },
    } as unknown as App;

    const result = await fetchMessageAndThread(app, {
      channelId: "C123",
      messageTs: "3.000",
    });

    expect(replies).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ channel: "C123", ts: "3.000" }),
    );
    expect(replies).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ cursor: "next" }),
    );
    expect(result.root.ts).toBe("1.000");
    expect(result.messages.map((message) => message.ts)).toEqual([
      "1.000",
      "2.000",
      "3.000",
    ]);
    expect(getPermalink).toHaveBeenCalledWith({
      channel: "C123",
      message_ts: "1.000",
    });
  });
});
