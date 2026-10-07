import { describe, expect, it } from "vitest";
import { SQLiteIdeaRepository } from "./sqlite-idea-repository";

describe("SQLiteIdeaRepository", () => {
  it("finds an idea by the Slack thread root instead of the reacted reply", async () => {
    const repository = new SQLiteIdeaRepository(":memory:");

    await repository.insert({
      id: "idea-1",
      channelId: "C1",
      messageTs: "100.000",
      threadTs: "100.000",
      title: "아이디어",
      summary: "요약",
      status: "suggested",
      rawJson: "{}",
      syncedThreadJson: "[]",
    });

    await expect(repository.getBySlackThread("C1", "100.000")).resolves.toMatchObject({
      id: "idea-1",
      slack_thread_ts: "100.000",
    });
    await expect(repository.getBySlackThread("C1", "101.000")).resolves.toBeUndefined();
  });

  it("stores both Slack card locations for synchronized updates", async () => {
    const repository = new SQLiteIdeaRepository(":memory:");
    await repository.insert({
      id: "idea-2",
      channelId: "C1",
      messageTs: "200.000",
      threadTs: "200.000",
      title: "아이디어",
      summary: "요약",
      status: "suggested",
      rawJson: "{}",
      syncedThreadJson: "[]",
    });

    await repository.update("idea-2", {
      source_card_ts: "201.000",
      idea_list_channel_id: "C-LIST",
      idea_list_card_ts: "202.000",
      idea_list_permalink: "https://slack.com/list-card",
      last_refreshed_at: "2026-10-07T06:30:00.000Z",
    });

    await expect(repository.getById("idea-2")).resolves.toMatchObject({
      source_card_ts: "201.000",
      idea_list_channel_id: "C-LIST",
      idea_list_card_ts: "202.000",
      idea_list_permalink: "https://slack.com/list-card",
      last_refreshed_at: "2026-10-07T06:30:00.000Z",
    });
  });

  it("claims a proposed change once and clears it after an update", async () => {
    const repository = new SQLiteIdeaRepository(":memory:");
    await repository.insert({
      id: "idea-3", channelId: "C1", messageTs: "300.000", threadTs: "300.000",
      title: "아이디어", summary: "요약", status: "suggested", rawJson: "{}",
      syncedThreadJson: "[]",
    });
    await repository.update("idea-3", {
      pending_change_id: "proposal-1",
      pending_change_json: "{}",
      pending_change_state: "pending",
    });

    await expect(repository.claimPendingChange("idea-3", "proposal-1")).resolves.toBe(true);
    await expect(repository.claimPendingChange("idea-3", "proposal-1")).resolves.toBe(false);
    await expect(repository.claimPendingChange("idea-3", "other")).resolves.toBe(false);

    await repository.update("idea-3", {
      synced_thread_json: '[{"ts":"301.000","user":"U1","text":"수정"}]',
      pending_change_id: null,
      pending_change_json: null,
      pending_change_state: null,
      pending_change_started_at: null,
    });
    const updated = await repository.getById("idea-3");
    expect(updated?.synced_thread_json).toContain("301.000");
    expect(updated?.pending_change_id).toBeNull();
  });
});
