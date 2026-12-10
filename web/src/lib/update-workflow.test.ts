// The update.yml the screen offers to add must be the one this version runs.
// The workflow is looked up with a glob, so a copy made before v2, which has
// no update.yml, still builds and runs these tests.
import { describe, expect, it } from "vitest";
import TEMPLATE from "./update-workflow.yml?raw";

const workflows = import.meta.glob<string>("../../../.github/workflows/*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
});

describe("update-workflow.yml", () => {
  it("is the same as .github/workflows/update.yml", () => {
    const workflow = workflows["../../../.github/workflows/update.yml"];
    // Every repository with release.yml (v2 and later) has update.yml too.
    if (workflows["../../../.github/workflows/release.yml"] !== undefined)
      expect(workflow).toBeDefined();
    if (workflow !== undefined) expect(TEMPLATE).toBe(workflow);
  });
});
