// Which files are never passed on, in either direction: executables, and
// received files whose content does not match their name. Archives always
// need the user's approval to be given to an agent.
// See docs/04_design/01_external/07_security.md「8. 届いたメールの検査」 and
// docs/04_design/02_internal/03_processing_logic.md「6-4. 受け取った添付ファイルを渡す（`get_attachment`）」
import type { AttachmentBlock } from "./codes";

const BLOCKED_EXTENSIONS = new Set([
  ".exe",
  ".bat",
  ".cmd",
  ".com",
  ".msi",
  ".msp",
  ".scr",
  ".pif",
  ".vbs",
  ".vbe",
  ".js",
  ".jse",
  ".wsf",
  ".wsh",
  ".ps1",
  ".psm1",
  ".sh",
  ".bash",
  ".zsh",
  ".csh",
  ".app",
  ".dmg",
  ".pkg",
  ".jar",
  ".dll",
  ".so",
  ".dylib",
  ".cpl",
  ".hta",
  ".lnk",
  ".reg",
  ".inf",
  ".apk",
  ".deb",
  ".rpm",
  ".elf",
  ".bin",
]);

const BLOCKED_MIME_TYPES = new Set([
  "application/x-msdownload",
  "application/x-msdos-program",
  "application/x-executable",
  "application/x-sh",
  "application/x-bat",
  "application/x-dosexec",
  "application/vnd.microsoft.portable-executable",
  "application/java-archive",
  "application/x-apple-diskimage",
  "application/javascript",
  "text/javascript",
]);

const ARCHIVE_EXTENSIONS = new Set([
  ".zip",
  ".7z",
  ".rar",
  ".tar",
  ".gz",
  ".tgz",
  ".bz2",
  ".xz",
]);

const ARCHIVE_MIME_TYPES = new Set([
  "application/zip",
  "application/x-zip-compressed",
  "application/x-7z-compressed",
  "application/vnd.rar",
  "application/x-rar-compressed",
  "application/x-tar",
  "application/gzip",
  "application/x-gzip",
  "application/x-bzip2",
  "application/x-xz",
]);

/** What the first bytes of a file say it is. */
type Magic =
  | "executable"
  | "pdf"
  | "png"
  | "jpeg"
  | "gif"
  | "webp"
  | "zip"
  | "ole"
  | "gzip"
  | "7z"
  | "rar";

/** The content a known extension must have. */
const EXPECTED: Record<string, Magic> = {
  ".pdf": "pdf",
  ".png": "png",
  ".jpg": "jpeg",
  ".jpeg": "jpeg",
  ".gif": "gif",
  ".webp": "webp",
  ".zip": "zip",
  ".docx": "zip",
  ".xlsx": "zip",
  ".pptx": "zip",
  ".odt": "zip",
  ".ods": "zip",
  ".odp": "zip",
  ".epub": "zip",
  ".doc": "ole",
  ".xls": "ole",
  ".ppt": "ole",
  ".msg": "ole",
  ".gz": "gzip",
  ".tgz": "gzip",
  ".7z": "7z",
  ".rar": "rar",
};

/** Extensions of plain text: binary content behind them is a mismatch. */
const TEXT_EXTENSIONS = new Set([
  ".txt",
  ".csv",
  ".tsv",
  ".json",
  ".xml",
  ".html",
  ".htm",
  ".md",
  ".ics",
  ".vcf",
  ".eml",
]);

function extensionOf(name: string): string {
  const cleaned = name.trim().toLowerCase();
  const dot = cleaned.lastIndexOf(".");
  return dot === -1 ? "" : cleaned.slice(dot);
}

function mimeOf(type: string): string {
  return type.split(";")[0]?.trim().toLowerCase() ?? "";
}

/** Whether the extension or MIME type is an executable we refuse to pass on. */
export function isBlockedAttachment(name: string, type: string): boolean {
  return (
    BLOCKED_MIME_TYPES.has(mimeOf(type)) ||
    BLOCKED_EXTENSIONS.has(extensionOf(name))
  );
}

/** Whether the file is an archive, which is given only with approval. */
export function isArchive(name: string, type: string): boolean {
  return (
    ARCHIVE_EXTENSIONS.has(extensionOf(name)) ||
    ARCHIVE_MIME_TYPES.has(mimeOf(type))
  );
}

function startsWith(bytes: Uint8Array, prefix: readonly number[], at = 0) {
  return (
    bytes.length >= at + prefix.length &&
    prefix.every((byte, i) => bytes[at + i] === byte)
  );
}

function ascii(text: string): number[] {
  return [...text].map((c) => c.charCodeAt(0));
}

/** What the content is, from its first bytes, or null when not known. */
/** How many first bytes blockOf needs to know what the content is. */
export const SNIFF_BYTES = 16;

function magicOf(bytes: Uint8Array): Magic | null {
  if (
    startsWith(bytes, ascii("MZ")) ||
    startsWith(bytes, [0x7f, ...ascii("ELF")]) ||
    startsWith(bytes, [0xfe, 0xed, 0xfa, 0xce]) ||
    startsWith(bytes, [0xfe, 0xed, 0xfa, 0xcf]) ||
    startsWith(bytes, [0xce, 0xfa, 0xed, 0xfe]) ||
    startsWith(bytes, [0xcf, 0xfa, 0xed, 0xfe]) ||
    startsWith(bytes, [0xca, 0xfe, 0xba, 0xbe])
  )
    return "executable";
  if (startsWith(bytes, ascii("%PDF-"))) return "pdf";
  if (startsWith(bytes, [0x89, ...ascii("PNG")])) return "png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith(bytes, ascii("GIF8"))) return "gif";
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8))
    return "webp";
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return "zip";
  if (startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) return "zip";
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))
    return "ole";
  if (startsWith(bytes, [0x1f, 0x8b])) return "gzip";
  if (startsWith(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return "7z";
  if (startsWith(bytes, ascii("Rar!"))) return "rar";
  return null;
}

/**
 * Why a received file must never be given, or null when it may be: an
 * executable by name, type, or content, or content that does not match the
 * extension (a renamed file).
 */
export function blockOf(
  name: string,
  type: string,
  bytes: Uint8Array,
): AttachmentBlock | null {
  const magic = magicOf(bytes);
  if (isBlockedAttachment(name, type) || magic === "executable")
    return "executable";
  const extension = extensionOf(name);
  const expected = EXPECTED[extension];
  if (expected !== undefined) return magic === expected ? null : "mismatch";
  if (TEXT_EXTENSIONS.has(extension) && magic !== null) return "mismatch";
  return null;
}
