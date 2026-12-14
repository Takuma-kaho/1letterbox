// delete_all_data: the self-hosted version's "delete everything". Every file
// in R2 and every row is deleted. Files go first, because R2 cannot be
// called in a transaction: if deleting them stops part way, the rows are
// still there and the user can run it again.
// See docs/04_design/02_internal/04_screen_detail.md「3-9. S07 設定（一般・データ管理＋S06・S08・S09を統合）」 and
// docs/04_design/02_internal/03_processing_logic.md「11. すべてのデータを消す」
import { z } from "zod";
import { SCREEN_API, type ParsedScreenInput } from "../../shared/screen-api";
import type { Db } from "../../store/db";
import { deleteFiles } from "../../store/files";
import { getUser } from "../../store/users";
import type { OperationDefinition } from "../core/operation";

/** Keys R2 lists at a time. */
const LIST_LIMIT = 1000;

/** Delete every file whose key starts with the prefix. */
export async function deleteFilesWithPrefix(
  files: Pick<R2Bucket, "list" | "delete">,
  prefix: string,
): Promise<void> {
  // Each round deletes what it listed, so the next list starts again at the
  // beginning instead of following a cursor past deleted keys.
  for (;;) {
    const listed = await files.list({ prefix, limit: LIST_LIMIT });
    if (listed.objects.length === 0) return;
    await deleteFiles(
      files,
      listed.objects.map((o) => o.key),
    );
    if (!listed.truncated) return;
  }
}

const TableName = z.object({ name: z.string() });

/**
 * Delete every row of every table. The tables are read from the database,
 * so a table added later is deleted too. Links between tables are checked
 * at the end of the transaction, when all of them are empty.
 */
export function deleteAllRows(db: Db): void {
  const tables = db.all(
    TableName,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
  );
  db.run("PRAGMA defer_foreign_keys = ON");
  for (const { name } of tables) db.run(`DELETE FROM "${name}"`);
}

export const deleteAllData: OperationDefinition<
  ParsedScreenInput<"delete_all_data">,
  never
> = {
  name: "delete_all_data",
  actors: ["user"],
  input: SCREEN_API.delete_all_data.input,
  writes: true,
  tier: () => 3,
  inScope: () => true,
  // The deleting is done after this, in afterCommit, files first.
  run: () => ({ status: "ok", message_id: "I05" }),
  async afterCommit(env, step) {
    const files = env.config.files;
    // Every file key starts with the user's ID (FL5).
    const userId = env.commit((ctx) => getUser(ctx.db)?.id ?? null);
    if (files !== undefined && userId !== null)
      await deleteFilesWithPrefix(files, `${userId}/`);
    env.commit((ctx) => {
      deleteAllRows(ctx.db);
    });
    return step;
  },
  storedResult: (result) => result,
};
