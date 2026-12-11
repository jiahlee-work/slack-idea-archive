import { env } from "../config";
import type { DbProviderName } from "../config";
import type { IdeaRepository } from "./idea-repository";
import { SQLiteIdeaRepository } from "./sqlite-idea-repository";

export type {
  IdeaRecord,
  IdeaRepository,
  IdeaStatus,
  InsertIdeaInput,
  UpdateIdeaPatch,
} from "./idea-repository";

export function createIdeaRepository(provider: DbProviderName): IdeaRepository {
  switch (provider) {
    case "sqlite":
      return new SQLiteIdeaRepository(env.SQLITE_DATABASE_PATH);
  }
}

export const ideaRepository = createIdeaRepository(env.DB_PROVIDER);
