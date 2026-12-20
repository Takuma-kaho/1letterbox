import { slotHeaders, checkSlot } from "./browser-slot";
// Typed screen API client boundary validated against src/shared/screen-api.ts.
// Both the real HTTP client (/api/ops/{operation}) and the in-memory stage 5
// mock implement ScreenApiClient so screens never need to change when wiring
// up the backend.
import type { ErrorStatus, ResultStatus } from "../../../src/shared/codes";
import { randomPart, type WaitId } from "../../../src/shared/ids";
import type { MessageId } from "../../../src/shared/messages";
import {
  SCREEN_API,
  screenResultSchema,
  type ScreenInput,
  type ScreenOperationName,
  type ScreenOutput,
} from "../../../src/shared/screen-api";

export type ScreenApiResult<Name extends ScreenOperationName> = {
  status: ResultStatus | ErrorStatus;
  data?: ScreenOutput<Name> | undefined;
  request_id?: WaitId | undefined;
  retry_after?: number | undefined;
  message_id: MessageId;
  message_params?: Record<string, string | number> | undefined;
};

export type ScreenApiOutcome<Name extends ScreenOperationName> =
  | { kind: "result"; result: ScreenApiResult<Name> }
  | { kind: "unauthorized" }
  | { kind: "network_error"; message_id: "E02" };

/** What export_data gives back: the file, or a result as other operations give. */
export type ExportFileOutcome =
  { kind: "file"; blob: Blob; name: string } | ScreenApiOutcome<"export_data">;

export type ScreenApiClient = {
  call<Name extends ScreenOperationName>(
    operation: Name,
    input: ScreenInput<Name>,
  ): Promise<ScreenApiOutcome<Name>>;
  /** export_data, which answers with the export file when it succeeds. */
  exportData?(input: ScreenInput<"export_data">): Promise<ExportFileOutcome>;
};

/** The file name in a Content-Disposition header, or a default. */
export function fileNameOf(disposition: string | null): string {
  const match = /filename="([^"]+)"/.exec(disposition ?? "");
  return match?.[1] ?? "1letterbox-export.zip";
}

/** Validate a raw JSON response against the exact operation result schema. */
export function parseScreenResult<Name extends ScreenOperationName>(
  operation: Name,
  raw: unknown,
): ScreenApiResult<Name> | null {
  const parsed = screenResultSchema(operation).safeParse(raw);
  if (!parsed.success) return null;
  // Validated directly against screenResultSchema(operation) on the line above;
  // TypeScript widens indexed const-map return types across generic Name.
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return parsed.data as ScreenApiResult<Name>;
}

/** Generate a disposable request_key for shared agent/screen write operations. */
export function makeRequestKey(): string {
  return `ui_${randomPart(16)}`;
}

/** Real HTTP client calling POST /api/ops/{operation} with session cookies. */
export function createHttpScreenApiClient(
  onUnauthorized?: () => void,
): ScreenApiClient {
  return {
    async call(operation, input) {
      const checkedInput = SCREEN_API[operation].input.parse(input);
      try {
        const response = await fetch(`/api/ops/${operation}`, {
          method: "POST",
          headers: { ...slotHeaders(), "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(checkedInput),
        });
        checkSlot(response);
        if (response.status === 401) {
          onUnauthorized?.();
          return { kind: "unauthorized" };
        }
        if (!response.ok) return { kind: "network_error", message_id: "E02" };
        const json: unknown = await response.json();
        const result = parseScreenResult(operation, json);
        if (result !== null) return { kind: "result", result };
        return { kind: "network_error", message_id: "E02" };
      } catch {
        return { kind: "network_error", message_id: "E02" };
      }
    },
    async exportData(input) {
      const checkedInput = SCREEN_API.export_data.input.parse(input);
      try {
        const response = await fetch("/api/ops/export_data", {
          method: "POST",
          headers: { ...slotHeaders(), "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(checkedInput),
        });
        checkSlot(response);
        if (response.status === 401) {
          onUnauthorized?.();
          return { kind: "unauthorized" };
        }
        if (!response.ok) return { kind: "network_error", message_id: "E02" };
        if (response.headers.get("Content-Type") === "application/zip") {
          // The whole file is read before it is saved, so a file cut off on
          // the way is not saved as if it were whole.
          return {
            kind: "file",
            blob: await response.blob(),
            name: fileNameOf(response.headers.get("Content-Disposition")),
          };
        }
        const result = parseScreenResult("export_data", await response.json());
        if (result !== null) return { kind: "result", result };
        return { kind: "network_error", message_id: "E02" };
      } catch {
        return { kind: "network_error", message_id: "E02" };
      }
    },
  };
}

/** Save a file the browser received, as a download. */
export function saveFile(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Give the browser time to start the download before the URL is let go.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
