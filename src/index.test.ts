import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IdeaChangeProposal } from "./ai";
import type { IdeaRecord, UpdateIdeaPatch } from "./storage/idea-repository";
import type { NotionIdeaSnapshot } from "./notion";
import { discussionMessages } from "./slack/slack";
import "./index";

const mocks = vi.hoisted(() => ({
  actions: new Map<string, (input: any) => Promise<void>>(),
  events: new Map<string, (input: any) => Promise<void>>(),
  postMessage: vi.fn(), updateMessage: vi.fn(), fetchThread: vi.fn(),
  getById: vi.fn(), getBySlackThread: vi.fn(), updateIdea: vi.fn(), claimPendingChange: vi.fn(),
  proposeChanges: vi.fn(), createNotionPage: vi.fn(), getNotionSnapshot: vi.fn(),
  hasNotionChange: vi.fn(), appendNotionChange: vi.fn(),
}));

vi.mock("@slack/bolt", () => ({
  App: class {
    client = { chat: { postMessage: mocks.postMessage, update: mocks.updateMessage, getPermalink: vi.fn() } };
    event(name: string, handler: (input: any) => Promise<void>) { mocks.events.set(name, handler); }
    action(name: string, handler: (input: any) => Promise<void>) { mocks.actions.set(name, handler); }
    async start() {}
  },
}));
vi.mock("./config", () => ({ env: { SLACK_BOT_TOKEN: "test", SLACK_APP_TOKEN: "test", IDEA_REACTION: "bulb", IDEA_LIST_CHANNEL_MODE: "off" } }));
vi.mock("./storage/db", () => ({ ideaRepository: {
  getById: mocks.getById, getBySlackThread: mocks.getBySlackThread,
  update: mocks.updateIdea, claimPendingChange: mocks.claimPendingChange,
} }));
vi.mock("./ai", () => ({ ideaSummarizer: { proposeChanges: mocks.proposeChanges } }));
vi.mock("./notion", () => ({
  createNotionPage: mocks.createNotionPage,
  getNotionIdeaSnapshot: mocks.getNotionSnapshot,
  hasNotionChange: mocks.hasNotionChange,
  appendNotionChange: mocks.appendNotionChange,
}));
vi.mock("./slack/idea-list-channel", () => ({ resolveIdeaListChannel: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./slack/slack", async (importOriginal) => ({
  ...await importOriginal<typeof import("./slack/slack")>(),
  fetchMessageAndThread: mocks.fetchThread,
}));

const messages = [
  { ts: "1.000", user: "U1", text: "원래 방향" },
  { ts: "2.000", user: "U2", text: "새 방향을 검토하자", thread_ts: "1.000" },
];
const initialThreadJson = JSON.stringify(discussionMessages(messages.slice(0, 1)));
const fullThreadJson = JSON.stringify(discussionMessages(messages));
const snapshot: NotionIdeaSnapshot = {
  title: "아이디어", summary: "원래 방향", problemContext: "기존 문제",
  decisions: [], openQuestions: [], latestChanges: [], status: "검토 필요",
  owners: [], refreshedAt: "2026-10-07T00:00:00.000Z", url: "https://notion.so/page",
};
const proposal: IdeaChangeProposal = {
  current: {
    title: "새 방향", summary: "새 방향을 검토", problem_context: "기존 문제",
    status_suggestion: "needs_review", decisions: [], open_questions: [], action_ready: false,
  },
  changes: [{ kind: "direction", description: "기존 안 대신 새 방향 검토", source_message_ts: ["2.000"] }],
};

function idea(): IdeaRecord {
  return {
    id: "idea-1", slack_channel_id: "C1", slack_message_ts: "1.000",
    slack_thread_ts: "1.000", slack_permalink: "https://slack.com/thread",
    slack_author_id: "U1", title: "아이디어", summary: "원래 방향",
    status: "needs_review", notion_page_id: "page-1", notion_url: "https://notion.so/page",
    source_card_ts: "card-1", idea_list_channel_id: null, idea_list_card_ts: null,
    idea_list_permalink: null, last_refreshed_at: null, raw_json: "{}",
    synced_thread_json: initialThreadJson, pending_change_id: null,
    pending_change_json: null, pending_change_state: null, pending_change_started_at: null,
  };
}

function fingerprint() {
  return JSON.stringify({
    title: snapshot.title, summary: snapshot.summary,
    problemContext: snapshot.problemContext, decisions: snapshot.decisions,
    openQuestions: snapshot.openQuestions, latestChanges: snapshot.latestChanges,
  });
}

function action(name: string) {
  const handler = mocks.actions.get(name);
  if (!handler) throw new Error(`Missing action ${name}`);
  return handler;
}

describe("Slack actions for Notion ideas", () => {
  let record: IdeaRecord;

  beforeEach(() => {
    vi.clearAllMocks();
    record = idea();
    mocks.getById.mockImplementation(async () => record);
    mocks.getBySlackThread.mockImplementation(async () => record);
    mocks.updateIdea.mockImplementation(async (_id: string, patch: UpdateIdeaPatch) => { Object.assign(record, patch); });
    mocks.claimPendingChange.mockImplementation(async (_id: string, proposalId: string) => {
      if (record.pending_change_id !== proposalId || record.pending_change_state !== "pending") return false;
      record.pending_change_state = "applying";
      return true;
    });
    mocks.fetchThread.mockResolvedValue({ root: messages[0], messages, permalink: "https://slack.com/thread" });
    mocks.getNotionSnapshot.mockResolvedValue(snapshot);
    mocks.hasNotionChange.mockResolvedValue(false);
    mocks.postMessage.mockResolvedValue({ ts: "reply-1" });
    mocks.updateMessage.mockResolvedValue({ ok: true });
    mocks.appendNotionChange.mockResolvedValue(undefined);
  });

  it("saves an idea once and refreshes the existing card from the Slack action", async () => {
    record.notion_page_id = null;
    record.notion_url = null;
    record.source_card_ts = null;
    mocks.createNotionPage.mockResolvedValue({ pageId: "page-1", url: snapshot.url });
    const save = action("save_to_notion");
    const input = {
      ack: vi.fn(),
      body: {
        actions: [{ value: record.id }],
        container: { channel_id: "C1", message_ts: "original-card" },
      },
      client: { chat: { postMessage: mocks.postMessage, update: mocks.updateMessage } },
      logger: { error: vi.fn() },
    };

    await save(input);
    await save(input);

    expect(mocks.createNotionPage).toHaveBeenCalledOnce();
    expect(record.notion_page_id).toBe("page-1");
    expect(record.source_card_ts).toBe("original-card");
    expect(mocks.updateMessage).toHaveBeenCalledWith(expect.objectContaining({
      channel: "C1",
      ts: "original-card",
    }));
    expect(mocks.postMessage).not.toHaveBeenCalled();
  });

  it("keeps the last applied checkpoint when Gemini finds no meaningful change", async () => {
    mocks.proposeChanges.mockResolvedValue({ current: proposal.current, changes: [] });
    const handler = mocks.events.get("reaction_added");
    if (!handler) throw new Error("Missing reaction handler");
    await handler({
      event: { reaction: "bulb", item: { type: "message", channel: "C1", ts: "2.000" } },
      client: { chat: { postMessage: mocks.postMessage } }, logger: { error: vi.fn() },
    });
    expect(record.synced_thread_json).toBe(initialThreadJson);
    expect(mocks.updateIdea).not.toHaveBeenCalled();
    expect(mocks.postMessage).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining("기록할 만한 내용 변경은 없습니다") }));
  });

  it("keeps Notion applied even when the Slack card update fails", async () => {
    record.pending_change_id = "proposal-1";
    record.pending_change_state = "pending";
    record.pending_change_json = JSON.stringify({ proposal, threadJson: fullThreadJson, notionFingerprint: fingerprint() });
    mocks.updateMessage.mockRejectedValueOnce(new Error("Slack unavailable"));
    const handler = action("apply_notion_changes");
    const input = {
      ack: vi.fn(), body: { actions: [{ value: "idea-1:proposal-1" }] },
      client: { chat: { postMessage: mocks.postMessage, update: mocks.updateMessage } },
      logger: { error: vi.fn() },
    };
    await handler(input);
    expect(mocks.appendNotionChange).toHaveBeenCalledOnce();
    expect(record.synced_thread_json).toBe(fullThreadJson);
    expect(record.pending_change_id).toBeNull();
    expect(mocks.postMessage).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining("Slack 카드 갱신에 실패") }));
    await handler(input);
    expect(mocks.appendNotionChange).toHaveBeenCalledOnce();
  });

  it("rejects an outdated proposal when the discussion changed before confirmation", async () => {
    record.pending_change_id = "proposal-3";
    record.pending_change_state = "pending";
    record.pending_change_json = JSON.stringify({ proposal, threadJson: fullThreadJson, notionFingerprint: fingerprint() });
    mocks.fetchThread.mockResolvedValue({
      root: messages[0],
      messages: [...messages, { ts: "3.000", user: "U3", text: "다시 검토하자" }],
    });
    await action("apply_notion_changes")({
      ack: vi.fn(), body: { actions: [{ value: "idea-1:proposal-3" }] },
      client: { chat: { postMessage: mocks.postMessage, update: mocks.updateMessage } },
      logger: { error: vi.fn() },
    });
    expect(mocks.appendNotionChange).not.toHaveBeenCalled();
    expect(record.synced_thread_json).toBe(initialThreadJson);
    expect(record.pending_change_id).toBeNull();
    expect(mocks.postMessage).toHaveBeenCalledWith(expect.objectContaining({
      text: expect.stringMatching(/제안 이후 대화가 바뀌었습니다.*업데이트 버튼/),
    }));
  });

  it("finishes a partially applied Notion revision even if the discussion grew", async () => {
    record.pending_change_id = "proposal-2";
    record.pending_change_state = "pending";
    record.pending_change_json = JSON.stringify({ proposal, threadJson: fullThreadJson, notionFingerprint: fingerprint() });
    mocks.hasNotionChange.mockResolvedValue(true);
    mocks.fetchThread.mockResolvedValue({ root: messages[0], messages: [...messages, { ts: "3.000", user: "U3", text: "다음 의견" }] });
    await action("apply_notion_changes")({
      ack: vi.fn(), body: { actions: [{ value: "idea-1:proposal-2" }] },
      client: { chat: { postMessage: mocks.postMessage, update: mocks.updateMessage } },
      logger: { error: vi.fn() },
    });
    expect(mocks.fetchThread).not.toHaveBeenCalled();
    expect(record.synced_thread_json).toBe(fullThreadJson);
    expect(record.pending_change_id).toBeNull();
    expect(mocks.appendNotionChange).toHaveBeenCalledOnce();
  });
});
