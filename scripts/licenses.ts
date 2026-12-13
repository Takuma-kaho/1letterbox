// Assemble the same notices for the self-hosted app and the public site.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Read the release documents from the repository root for /licenses.txt. */
export function licenseText(root: string): string {
  return ["LICENSE", "TRADEMARK.md", "THIRD_PARTY_NOTICES.txt"]
    .map((file) => file + "\n\n" + readFileSync(join(root, file), "utf8"))
    .join("\n");
}
