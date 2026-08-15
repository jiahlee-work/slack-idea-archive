import Database from "better-sqlite3";
import type {
  IdeaRecord,
  IdeaRepository,
  InsertIdeaInput,
  UpdateIdeaPatch,
} from "./idea-repository";

export class SQLiteIdeaRepository implements IdeaRepository {
  private readonly db: Database.Database;

  constructor(databasePath: string) {
    this.db = new Database(databasePath);
    this.db.pragma("journal_mode = WAL");
    this.migrate();
  }

  async getBySlackMessage(channelId: string, messageTs: string) {
    return this.db
      .prepare(
        `SELECT * FROM ideas WHERE slack_channel_id = ? AND slack_message_ts = ?`,
      )
      .get(channelId, messageTs) as IdeaRecord | undefined;
  }

  async insert(input: InsertIdeaInput) {
    const now = new Date().toISOString();

    this.db
      .prepare(
        `
        INSERT INTO ideas (
          id, slack_channel_id, slack_message_ts, slack_thread_ts,
          slack_permalink, slack_author_id, title, summary, status, raw_json,
          created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      )
      .run(
        input.id,
        input.channelId,
        input.messageTs,
        input.threadTs,
        input.permalink ?? null,
        input.authorId ?? null,
        input.title,
        input.summary,
        input.status,
        input.rawJson,
        now,
        now,
      );
  }

  async update(id: string, patch: UpdateIdeaPatch) {
    const allowed = [
      "status",
      "notion_page_id",
      "notion_url",
    ] as const;

    const entries = Object.entries(patch).filter(([key]) =>
      allowed.includes(key as (typeof allowed)[number]),
    );

    if (entries.length === 0) return;

    const setClause = entries.map(([key]) => `${key} = ?`).join(", ");
    const values = entries.map(([, value]) => value ?? null);

    this.db
      .prepare(
        `
        UPDATE ideas
        SET ${setClause}, updated_at = ?
        WHERE id = ?
      `,
      )
      .run(...values, new Date().toISOString(), id);
  }

  async getById(id: string) {
    return this.db.prepare(`SELECT * FROM ideas WHERE id = ?`).get(id) as
      | IdeaRecord
      | undefined;
  }

  private migrate() {
    this.db.exec(`
    CREATE TABLE IF NOT EXISTS ideas (
      id TEXT PRIMARY KEY,
      slack_channel_id TEXT NOT NULL,
      slack_message_ts TEXT NOT NULL,
      slack_thread_ts TEXT NOT NULL,
      slack_permalink TEXT,
      slack_author_id TEXT,

      title TEXT,
      summary TEXT,
      status TEXT NOT NULL DEFAULT 'suggested',

      notion_page_id TEXT,
      notion_url TEXT,

      raw_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,

      UNIQUE(slack_channel_id, slack_message_ts)
    );
    `);
  }
}
