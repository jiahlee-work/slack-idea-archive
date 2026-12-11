export type IdeaStatus =
  | "suggested"
  | "needs_review"
  | "developing"
  | "on_hold"
  | "rejected"
  | "done";

export type IdeaRecord = {
  id: string;
  slack_channel_id: string;
  slack_message_ts: string;
  slack_thread_ts: string;
  slack_permalink: string | null;
  slack_author_id: string | null;
  title: string | null;
  summary: string | null;
  status: IdeaStatus;
  notion_page_id: string | null;
  notion_url: string | null;
  source_card_ts: string | null;
  idea_list_channel_id: string | null;
  idea_list_card_ts: string | null;
  idea_list_permalink: string | null;
  last_refreshed_at: string | null;
  raw_json: string | null;
  synced_thread_json: string | null;
  pending_change_id: string | null;
  pending_change_json: string | null;
  pending_change_state: string | null;
  pending_change_started_at: string | null;
};

export type InsertIdeaInput = {
  id: string;
  channelId: string;
  messageTs: string;
  threadTs: string;
  permalink?: string;
  authorId?: string;
  title: string;
  summary: string;
  status: IdeaStatus;
  rawJson: string;
  syncedThreadJson: string;
};

export type UpdateIdeaPatch = Pick<
  Partial<IdeaRecord>,
  | "status"
  | "notion_page_id"
  | "notion_url"
  | "source_card_ts"
  | "idea_list_channel_id"
  | "idea_list_card_ts"
  | "idea_list_permalink"
  | "last_refreshed_at"
  | "synced_thread_json"
  | "pending_change_id"
  | "pending_change_json"
  | "pending_change_state"
  | "pending_change_started_at"
>;

export interface IdeaRepository {
  getBySlackThread(
    channelId: string,
    threadTs: string,
  ): Promise<IdeaRecord | undefined>;
  insert(input: InsertIdeaInput): Promise<void>;
  update(id: string, patch: UpdateIdeaPatch): Promise<void>;
  getById(id: string): Promise<IdeaRecord | undefined>;
  list(): Promise<IdeaRecord[]>;
  getSetting(key: string): Promise<string | undefined>;
  setSetting(key: string, value: string): Promise<void>;
  claimPendingChange(id: string, proposalId: string): Promise<boolean>;
}
