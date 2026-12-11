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

  async getBySlackThread(channelId: string, threadTs: string) {
    return this.db
      .prepare(
        `SELECT * FROM ideas WHERE slack_channel_id = ? AND slack_thread_ts = ?`,
      )
      .get(channelId, threadTs) as IdeaRecord | undefined;
  }

  async insert(input: InsertIdeaInput) {
    const now = new Date().toISOString();

    this.db
      .prepare(
        `
        INSERT INTO ideas (
          id, slack_channel_id, slack_message_ts, slack_thread_ts,
          slack_permalink, slack_author_id, title, summary, status, raw_json,
          synced_thread_json, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        input.syncedThreadJson,
        now,
        now,
      );
  }

  async update(id: string, patch: UpdateIdeaPatch) {
    const allowed = [
      "status",
      "notion_page_id",
      "notion_url",
      "source_card_ts",
      "idea_list_channel_id",
      "idea_list_card_ts",
      "idea_list_permalink",
      "last_refreshed_at",
      "synced_thread_json",
      "pending_change_id",
      "pending_change_json",
      "pending_change_state",
      "pending_change_started_at",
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

  async list() {
    return this.db
      .prepare(`SELECT * FROM ideas ORDER BY updated_at DESC`)
      .all() as IdeaRecord[];
  }

  async getSetting(key: string) {
    const row = this.db
      .prepare(`SELECT value FROM app_settings WHERE key = ?`)
      .get(key) as { value: string } | undefined;
    return row?.value;
  }

  async setSetting(key: string, value: string) {
    this.db
      .prepare(`INSERT INTO app_settings (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(key, value);
  }

  async claimPendingChange(id: string, proposalId: string) {
    const now = new Date().toISOString();
    const stale = new Date(Date.now() - 10 * 60_000).toISOString();
    const result = this.db
      .prepare(`
        UPDATE ideas
        SET pending_change_state = 'applying',
            pending_change_started_at = ?, updated_at = ?
        WHERE id = ? AND pending_change_id = ?
          AND (
            pending_change_state = 'pending'
            OR (pending_change_state = 'applying' AND pending_change_started_at < ?)
          )
      `)
      .run(now, now, id, proposalId, stale);
    return result.changes === 1;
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
      source_card_ts TEXT,
      idea_list_channel_id TEXT,
      idea_list_card_ts TEXT,
      idea_list_permalink TEXT,
      last_refreshed_at TEXT,

      raw_json TEXT,
      synced_thread_json TEXT,
      pending_change_id TEXT,
      pending_change_json TEXT,
      pending_change_state TEXT,
      pending_change_started_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,

      UNIQUE(slack_channel_id, slack_message_ts)
    );

    `);

    this.ensureColumn("source_card_ts", "TEXT");
    this.ensureColumn("idea_list_channel_id", "TEXT");
    this.ensureColumn("idea_list_card_ts", "TEXT");
    this.ensureColumn("idea_list_permalink", "TEXT");
    this.ensureColumn("last_refreshed_at", "TEXT");
    this.ensureColumn("synced_thread_json", "TEXT");
    this.ensureColumn("pending_change_id", "TEXT");
    this.ensureColumn("pending_change_json", "TEXT");
    this.ensureColumn("pending_change_state", "TEXT");
    this.ensureColumn("pending_change_started_at", "TEXT");

    this.db.exec(`

    UPDATE ideas
    SET status = 'suggested'
    WHERE status = 'notion_created';

    CREATE UNIQUE INDEX IF NOT EXISTS ideas_slack_thread_unique
    ON ideas(slack_channel_id, slack_thread_ts);

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    `);
  }

  private ensureColumn(name: string, type: string) {
    const columns = this.db.prepare("PRAGMA table_info(ideas)").all() as Array<{
      name: string;
    }>;

    if (columns.some((column) => column.name === name)) return;
    this.db.exec(`ALTER TABLE ideas ADD COLUMN ${name} ${type}`);
  }
}
