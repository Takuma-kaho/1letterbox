import { describe, expect, it } from "vitest";
import { TEST_ENCRYPTION_KEY } from "../../test/helpers/executor";
import { FILE_LINK_PREFIX, makeFileLinkPath, readFileLink } from "./file-link";

const FILE = {
  content_key: "usr_x/m_1/a_1",
  name: "請求書 2026.pdf",
  type: "application/pdf",
  expires_at: 10_000,
};

describe("file links", () => {
  it("names the file until it expires", async () => {
    const path = await makeFileLinkPath(TEST_ENCRYPTION_KEY, FILE);
    expect(path.startsWith(FILE_LINK_PREFIX)).toBe(true);
    const token = path.slice(FILE_LINK_PREFIX.length);
    expect(await readFileLink(TEST_ENCRYPTION_KEY, token, 9_999)).toEqual(FILE);
    expect(await readFileLink(TEST_ENCRYPTION_KEY, token, 10_000)).toBeNull();
  });

  it("refuses links that were changed or made with another key", async () => {
    const token = (await makeFileLinkPath(TEST_ENCRYPTION_KEY, FILE)).slice(
      FILE_LINK_PREFIX.length,
    );
    const [body = "", signature = ""] = token.split(".");
    const other = (
      await makeFileLinkPath(TEST_ENCRYPTION_KEY, {
        ...FILE,
        content_key: "usr_x/m_2/a_2",
      })
    ).slice(FILE_LINK_PREFIX.length);
    const otherBody = other.split(".")[0] ?? "";
    for (const bad of [
      `${otherBody}.${signature}`,
      `${body}.${"0".repeat(64)}`,
      `${body}`,
      `${body}.${signature}.x`,
      `!!.${signature}`,
    ])
      expect(await readFileLink(TEST_ENCRYPTION_KEY, bad, 0)).toBeNull();
    expect(await readFileLink(btoa("k".repeat(32)), token, 0)).toBeNull();
  });
});
