export type IdeaStatus =
  | "suggested"
  | "needs_review"
  | "developing"
  | "on_hold"
  | "rejected"
  | "done"
  | "notion_created";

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
  raw_json: string | null;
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
};

export type UpdateIdeaPatch = Pick<
  Partial<IdeaRecord>,
  "status" | "notion_page_id" | "notion_url"
>;

export interface IdeaRepository {
  getBySlackMessage(
    channelId: string,
    messageTs: string,
  ): Promise<IdeaRecord | undefined>;
  insert(input: InsertIdeaInput): Promise<void>;
  update(id: string, patch: UpdateIdeaPatch): Promise<void>;
  getById(id: string): Promise<IdeaRecord | undefined>;
}
