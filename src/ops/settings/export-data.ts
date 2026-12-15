// export_data: all of the user's data in one file, a zip encrypted with the
// user's password (AES-256). Rows are read a page at a time and files one at
// a time, and the zip is written as they are read, so a large mailbox does
// not have to fit in memory. Codes and secrets are left out.
// See docs/04_design/01_external/05_file_spec.md「4. FL2 書き出しのファイル」 and
// docs/04_design/02_internal/04_screen_detail.md「3-9. S07 設定（一般・データ管理＋S06・S08・S09を統合）」
import { ZipWriter, configure } from "@zip.js/zip.js/lib/zip-core-custom.js";
import { z } from "zod";
import { AuditLogId, newId } from "../../shared/ids";
import { errorNameOf, logEvent } from "../../shared/logger";
import { SCREEN_API, type ParsedScreenInput } from "../../shared/screen-api";
import { toIso } from "../../shared/time";
import { insertAuditLog } from "../../store/audit-logs";
import { getDataStore } from "../../store/data-store";
import type { Db, Row, SqlValue } from "../../store/db";
import type { OperationDefinition } from "../core/operation";
import {
  executeOperation,
  type ExecutorDeps,
  type OperationCall,
  type OperationOutcome,
} from "../core/run-operation";

// Compression runs on the platform's own streams, without web workers.
configure({ useWebWorkers: false });

/** The version of the file's layout, in manifest.json. */
export const EXPORT_FORMAT_VERSION = 1;

/** Rows read from the database at a time. */
const PAGE_SIZE = 200;

/**
 * The tables in the file, and the columns left out of each. Tables not
 * listed are not in the file: logins, codes, connection keys, notification
 * secrets, and what only lives while a call or a mail is in progress.
 */
export const EXPORT_TABLES: readonly {
  table: string;
  omit: readonly string[];
}[] = [
  { table: "users", omit: [] },
  { table: "agents", omit: [] },
  { table: "addresses", omit: [] },
  { table: "retired_addresses", omit: [] },
  { table: "services", omit: [] },
  { table: "service_domains", omit: [] },
  { table: "ledger_entries", omit: [] },
  // The forward address, its confirm code, and the sending key are left out.
  // They are made again when the mail is connected again.
  {
    table: "mail_connections",
    omit: ["forward_address", "confirm_code", "send_secret"],
  },
  { table: "view_rules", omit: [] },
  { table: "confirm_settings", omit: [] },
  { table: "attachment_rules", omit: [] },
  { table: "send_rules", omit: [] },
  { table: "personal_senders", omit: [] },
  { table: "sender_kinds", omit: [] },
  { table: "mails", omit: [] },
  { table: "attachments", omit: [] },
  { table: "outgoing_mails", omit: [] },
  { table: "outgoing_attachments", omit: [] },
  { table: "audit_logs", omit: [] },
];

/** The file name the browser saves, with the day it was made. */
export function exportFileName(now: number): string {
  return `1letterbox-export-${toIso(now).slice(0, 10)}.zip`;
}

/**
 * export_data: checks the password and records that the data was taken out.
 * The file itself is made by `buildExport` after this succeeds, since an
 * operation answers with JSON. The password is not kept anywhere.
 */
export const exportData: OperationDefinition<
  ParsedScreenInput<"export_data">,
  never
> = {
  name: "export_data",
  actors: ["user"],
  input: SCREEN_API.export_data.input,
  writes: true,
  tier: () => 3,
  inScope: () => true,
  run(ctx) {
    insertAuditLog(ctx.db, {
      id: newId(AuditLogId),
      at: ctx.now,
      actor: "user",
      agent_id: null,
      action: "data_exported",
      operation: null,
      result: "ok",
      target_id: null,
    });
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

export type ExportDeps = {
  db: Db;
  files: Pick<import("../../store/personal-files").FileStore, "get">;
  now: number;
  password: string;
};

const encoder = new TextEncoder();

/** A value as JSON can hold it. Bytes are written as base64. */
function jsonValue(value: SqlValue): string | number | null {
  if (value instanceof ArrayBuffer) {
    let binary = "";
    for (const byte of new Uint8Array(value))
      binary += String.fromCharCode(byte);
    return btoa(binary);
  }
  return value;
}

/** A row without its left-out columns and the paging column. */
function exportedRow(
  row: Row,
  omit: readonly string[],
): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  for (const [key, value] of Object.entries(row)) {
    if (key === "_rowid" || omit.includes(key)) continue;
    out[key] = jsonValue(value);
  }
  return out;
}

const RowSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.null(), z.instanceof(ArrayBuffer)]),
);

/** Read a table a page at a time, in the order the rows were added. */
function* pagesOf(db: Db, table: string): Generator<Row[]> {
  let after = 0;
  for (;;) {
    const page = db.all(
      RowSchema,
      `SELECT rowid AS _rowid, * FROM ${table} WHERE rowid > ? ORDER BY rowid LIMIT ?`,
      after,
      PAGE_SIZE,
    );
    if (page.length === 0) return;
    yield page;
    const last = page[page.length - 1]?._rowid;
    if (typeof last !== "number" || page.length < PAGE_SIZE) return;
    after = last;
  }
}

/** One table as a JSON array, written a page at a time. Counts the rows. */
function tableStream(
  db: Db,
  entry: { table: string; omit: readonly string[] },
  counts: Record<string, number>,
): ReadableStream<Uint8Array> {
  const pages = pagesOf(db, entry.table);
  let first = true;
  counts[entry.table] = 0;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode("["));
    },
    async pull(controller) {
      const next = pages.next();
      if (next.done === true) {
        controller.enqueue(encoder.encode("]\n"));
        controller.close();
        return;
      }
      const rows: Row[] = [];
      for (const row of next.value)
        rows.push(
          db.mail ? await db.mail.exportRow(db, entry.table, row) : row,
        );
      const text = rows
        .map((row) => JSON.stringify(exportedRow(row, entry.omit)))
        .join(",\n");
      controller.enqueue(encoder.encode(`${first ? "\n" : ",\n"}${text}`));
      first = false;
      counts[entry.table] = (counts[entry.table] ?? 0) + next.value.length;
    },
  });
}

/**
 * A file name that stays inside its folder when the zip is opened: no
 * folders, no control characters, and not empty.
 */
export function safeFileName(name: string): string {
  const cleaned = name
    .replace(/[\p{Cc}/\\:*?"<>|]/gu, "_")
    .trim()
    .replace(/^\.+/, "_")
    .slice(0, 200);
  return cleaned === "" ? "attachment" : cleaned;
}

/** The files to put in the zip: raw mails and attachments, received and sent. */
async function* filesOf(db: Db): AsyncGenerator<{ key: string; path: string }> {
  for (const page of pagesOf(db, "mails")) {
    for (const row of page) {
      const { id, raw_key: key } = row;
      if (typeof id === "string" && typeof key === "string")
        yield { key, path: `mails/${id}.eml` };
    }
  }
  for (const table of ["attachments", "outgoing_attachments"]) {
    for (const page of pagesOf(db, table)) {
      for (const row of page) {
        const {
          id,
          name,
          content_key: key,
        } = db.mail ? await db.mail.exportRow(db, table, row) : row;
        if (
          typeof id === "string" &&
          typeof name === "string" &&
          typeof key === "string"
        )
          yield { key, path: `attachments/${id}/${safeFileName(name)}` };
      }
    }
  }
}

async function writeExport(
  deps: ExportDeps,
  writable: WritableStream<Uint8Array>,
): Promise<void> {
  const zip = new ZipWriter(writable, {
    password: deps.password,
    encryptionStrength: 3,
    useWebWorkers: false,
  });
  const counts: Record<string, number> = {};
  for (const entry of EXPORT_TABLES) {
    await zip.add(
      `data/${entry.table}.json`,
      tableStream(deps.db, entry, counts),
    );
  }
  let fileCount = 0;
  for await (const file of filesOf(deps.db)) {
    // A file deleted while the export runs is skipped.
    const object = await deps.files.get(file.key);
    if (object === null) continue;
    await zip.add(file.path, object.body);
    fileCount++;
  }
  const manifest = {
    format: "1letterbox-export",
    version: EXPORT_FORMAT_VERSION,
    exported_at: toIso(deps.now),
    counts: { ...counts, files: fileCount },
  };
  await zip.add(
    "manifest.json",
    new Blob([JSON.stringify(manifest, null, 2)]).stream(),
  );
  await zip.close();
}

/**
 * Make the export file. The zip is written into the stream as the reader
 * takes it. If something fails on the way, the stream ends with an error,
 * so a broken file is not saved as if it were whole.
 */
export function buildExport(deps: ExportDeps): ReadableStream<Uint8Array> {
  let stream: TransformStreamDefaultController<Uint8Array> | undefined;
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>({
    start(controller) {
      stream = controller;
    },
  });
  writeExport(deps, writable).catch((error: unknown) => {
    logEvent("export_failed", { error_name: errorNameOf(error) });
    stream?.error(error);
  });
  return readable;
}

/** A screen call to export_data, as the entry received it. */
export type ExportCall = Omit<
  Extract<OperationCall, { channel: "api" }>,
  "operation"
>;

export type ExportOutcome =
  | OperationOutcome
  | { kind: "file"; name: string; stream: ReadableStream<Uint8Array> };

/**
 * Run export_data through the common flow (login, the other-site check, the
 * rate limit, the password check, the record), then make the file. Runs
 * inside the data store.
 */
export async function exportInStore(
  deps: ExecutorDeps,
  call: ExportCall,
): Promise<ExportOutcome> {
  const outcome = await executeOperation(deps, {
    ...call,
    operation: "export_data",
  });
  if (outcome.kind !== "result" || outcome.result.status !== "ok")
    return outcome;
  const files = deps.config.files;
  if (files === undefined) return { kind: "failed" };
  const { password } = SCREEN_API.export_data.input.parse(call.input);
  const now = deps.clock.now();
  return {
    kind: "file",
    name: exportFileName(now),
    stream: buildExport({ db: deps.db, files, now, password }),
  };
}

/** Send an export_data call to the data store. */
export function runExport(env: Env, call: ExportCall): Promise<ExportOutcome> {
  return getDataStore(env).exportData(call);
}
