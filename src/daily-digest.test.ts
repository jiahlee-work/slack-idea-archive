import type { WebClient } from "@slack/web-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startDailyDigest } from "./daily-digest";
import { getNotionIdeaSnapshot } from "./notion";
import { SQLiteIdeaRepository } from "./storage/sqlite-idea-repository";

vi.mock("./notion", () => ({ getNotionIdeaSnapshot: vi.fn() }));

const lastSentDate = "daily_digest_last_sent_date";

function setup(isPrivate = false) {
  const repository = new SQLiteIdeaRepository(":memory:");
  const postMessage = vi.fn().mockResolvedValue({ ok: true });
  const info = vi.fn();
  const logger = { error: vi.fn() };
  const client = { chat: { postMessage }, conversations: { info } } as unknown as WebClient;

  return {
    repository,
    postMessage,
    info,
    logger,
    start: () => startDailyDigest({
      client,
      repository,
      destination: { id: "C-DIGEST", isPrivate },
      time: "09:00",
      timeZone: "Asia/Seoul",
      logger,
    }),
  };
}

async function addIdea(
  repository: SQLiteIdeaRepository,
  id: string,
  channelId: string,
  ts: string,
  saved = true,
) {
  await repository.insert({
    id, channelId, messageTs: ts, threadTs: ts,
    title: id, summary: "요약", status: "suggested",
    rawJson: "{}", syncedThreadJson: "[]",
  });
  if (saved) await repository.update(id, { notion_page_id: id });
}

describe("daily digest", () => {
  let stop: (() => void) | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T00:00:00Z"));
    vi.mocked(getNotionIdeaSnapshot).mockReset();
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("sends once per local day, including across a scheduler restart", async () => {
    vi.setSystemTime(new Date("2026-12-10T23:59:00Z"));
    const { repository, postMessage, start } = setup();
    stop = start();

    await vi.advanceTimersByTimeAsync(0);
    expect(postMessage).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(postMessage).toHaveBeenCalledOnce();
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
      channel: "C-DIGEST",
      text: expect.stringContaining("아이디어 진행 현황 · 2026-12-11"),
    }));
    await expect(repository.getSetting(lastSentDate)).resolves.toBe("2026-12-11");

    stop();
    stop = start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(postMessage).toHaveBeenCalledOnce();

    vi.setSystemTime(new Date("2026-12-12T00:00:00Z"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(postMessage).toHaveBeenCalledTimes(2);
    await expect(repository.getSetting(lastSentDate)).resolves.toBe("2026-12-12");
  });

  it("includes active saved ideas from the destination and excludes private or unverified sources from a public digest", async () => {
    const { repository, postMessage, info, start } = setup();
    info.mockImplementation(async ({ channel }: { channel: string }) => ({
      channel: { id: channel, is_private: channel === "C-UNKNOWN" ? undefined : channel === "C-PRIVATE" },
    }));
    vi.mocked(getNotionIdeaSnapshot).mockImplementation(async ({ notion_page_id }) => ({
      title: notion_page_id ?? "", summary: "요약", owners: [], decisions: [],
      openQuestions: [], latestChanges: ["최근 결정"], refreshedAt: new Date().toISOString(),
      status: notion_page_id === "완료 아이디어" ? "완료" : notion_page_id === "폐기 아이디어" ? "폐기" : "검토 필요",
    }));

    await addIdea(repository, "같은 채널 아이디어", "C-DIGEST", "1.000");
    await addIdea(repository, "공개 아이디어", "C-PUBLIC", "2.000");
    await addIdea(repository, "비공개 아이디어", "C-PRIVATE", "3.000");
    await addIdea(repository, "확인 불가 아이디어", "C-UNKNOWN", "4.000");
    await addIdea(repository, "완료 아이디어", "C-PUBLIC", "5.000");
    await addIdea(repository, "폐기 아이디어", "C-PUBLIC", "6.000");
    await addIdea(repository, "미저장 아이디어", "C-PUBLIC", "7.000", false);

    stop = start();
    await vi.advanceTimersByTimeAsync(0);

    expect(postMessage).toHaveBeenCalledOnce();
    const text = postMessage.mock.calls[0][0].text;
    expect(text).toContain("총 2개");
    expect(text).toContain("같은 채널 아이디어");
    expect(text).toContain("공개 아이디어");
    expect(text).toContain("최근 변경: 최근 결정");
    expect(text).not.toMatch(/비공개 아이디어|확인 불가 아이디어|완료 아이디어|폐기 아이디어|미저장 아이디어/);
    expect(vi.mocked(getNotionIdeaSnapshot).mock.calls.map(([idea]) => idea.notion_page_id).sort())
      .toEqual(["같은 채널 아이디어", "공개 아이디어", "완료 아이디어", "폐기 아이디어"]);
  });

  it("includes private ideas when the digest destination is private", async () => {
    const { repository, postMessage, info, start } = setup(true);
    info.mockResolvedValue({ channel: { id: "C-PRIVATE", is_private: true } });
    vi.mocked(getNotionIdeaSnapshot).mockResolvedValue({
      title: "비공개 아이디어", summary: "요약", owners: [], decisions: [],
      openQuestions: [], latestChanges: [], refreshedAt: new Date().toISOString(), status: "검토 필요",
    });
    await addIdea(repository, "비공개 아이디어", "C-PRIVATE", "1.000");

    stop = start();
    await vi.advanceTimersByTimeAsync(0);

    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
      channel: "C-DIGEST",
      text: expect.stringContaining("비공개 아이디어"),
    }));
  });

  it("retries a failed Slack send without marking the digest as sent", async () => {
    const { repository, postMessage, logger, start } = setup();
    const error = new Error("Slack unavailable");
    postMessage.mockRejectedValueOnce(error);

    stop = start();
    await vi.advanceTimersByTimeAsync(0);
    expect(logger.error).toHaveBeenCalledWith(error);
    await expect(repository.getSetting(lastSentDate)).resolves.toBeUndefined();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(postMessage).toHaveBeenCalledTimes(2);
    await expect(repository.getSetting(lastSentDate)).resolves.toBe("2026-12-11");
  });

  it("retries recording a successful Slack send without posting it again", async () => {
    const { repository, postMessage, logger, start } = setup();
    const error = new Error("SQLite temporarily unavailable");
    vi.spyOn(repository, "setSetting").mockRejectedValueOnce(error);

    stop = start();
    await vi.advanceTimersByTimeAsync(0);
    expect(logger.error).toHaveBeenCalledWith(error);
    expect(postMessage).toHaveBeenCalledOnce();
    await expect(repository.getSetting(lastSentDate)).resolves.toBeUndefined();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(postMessage).toHaveBeenCalledOnce();
    await expect(repository.getSetting(lastSentDate)).resolves.toBe("2026-12-11");
  });
});
