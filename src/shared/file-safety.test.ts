import { describe, expect, it } from "vitest";
import { blockOf, isArchive, isBlockedAttachment } from "./file-safety";

const bytes = (text: string) => new TextEncoder().encode(text);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
const OLE = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

describe("received files", () => {
  it("never gives executables, by name, type, or content", () => {
    expect(blockOf("setup.exe", "application/octet-stream", bytes("x"))).toBe(
      "executable",
    );
    expect(blockOf("tool", "application/x-msdownload", bytes("x"))).toBe(
      "executable",
    );
    expect(blockOf("photo", "image/png", bytes("MZ\x90\x00"))).toBe(
      "executable",
    );
    expect(blockOf("run", "text/plain", bytes("\x7fELF"))).toBe("executable");
    expect(isBlockedAttachment("Script.PS1", "text/plain")).toBe(true);
  });

  it("never gives a file whose content does not match its name", () => {
    expect(blockOf("invoice.pdf", "application/pdf", PNG)).toBe("mismatch");
    expect(blockOf("photo.png", "image/png", bytes("%PDF-1.7"))).toBe(
      "mismatch",
    );
    expect(blockOf("notes.txt", "text/plain", ZIP)).toBe("mismatch");
    expect(blockOf("report.pdf", "application/pdf", bytes("hello"))).toBe(
      "mismatch",
    );
  });

  it("gives files whose content matches, and files of unknown kinds", () => {
    expect(blockOf("photo.PNG", "image/png", PNG)).toBeNull();
    expect(blockOf("invoice.pdf", "application/pdf", bytes("%PDF-1.7"))).toBe(
      null,
    );
    expect(blockOf("report.docx", "application/octet-stream", ZIP)).toBeNull();
    expect(blockOf("old.xls", "application/vnd.ms-excel", OLE)).toBeNull();
    expect(blockOf("notes.txt", "text/plain", bytes("hello"))).toBeNull();
    expect(blockOf("data.parquet", "application/octet-stream", ZIP)).toBeNull();
    expect(
      blockOf("a.jpg", "image/jpeg", new Uint8Array([0xff, 0xd8, 0xff, 0xe0])),
    ).toBeNull();
    expect(
      blockOf("a.gif", "image/gif", bytes("GIF89a")) ??
        blockOf("a.webp", "image/webp", bytes("RIFF0000WEBP")) ??
        blockOf("a.gz", "application/gzip", new Uint8Array([0x1f, 0x8b])) ??
        blockOf(
          "a.7z",
          "application/x-7z-compressed",
          new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]),
        ) ??
        blockOf("a.rar", "application/vnd.rar", bytes("Rar!")),
    ).toBeNull();
  });

  it("knows archives by name or type, not office files", () => {
    expect(isArchive("files.ZIP", "application/octet-stream")).toBe(true);
    expect(isArchive("files", "application/x-7z-compressed")).toBe(true);
    expect(isArchive("report.docx", "application/zip")).toBe(true);
    expect(isArchive("report.docx", "application/octet-stream")).toBe(false);
  });
});
