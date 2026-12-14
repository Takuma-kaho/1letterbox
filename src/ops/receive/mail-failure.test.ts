// A mail a stage gave up on: logged without content, and warned about on Home.
import { describe, expect, it } from "vitest";
import { approvalHarness } from "../../../test/helpers/approvals";
import { withDb } from "../../../test/helpers/db";
import { userRow } from "../../../test/helpers/rows";
import { MAIL_FAILED_WARN_MS } from "../../shared/config";
import { MailId, newId } from "../../shared/ids";
import { SCREEN_API } from "../../shared/screen-api";
import { insertUser } from "../../store/users";
import { getHomeSummary } from "../settings/home-summary";
import { recordMailFailure } from "./mail-failure";

describe("recordMailFailure and W10", () => {
  it("warns on Home with the count for a while, then stops", async () => {
    await withDb(async (db) => {
      insertUser(db, userRow());
      const t = await approvalHarness(db, [getHomeSummary]);
      const w10 = async () => {
        const outcome = await t.userCall("get_home_summary", {});
        if (outcome.kind !== "result") throw new Error("Expected a result.");
        return SCREEN_API.get_home_summary.output
          .parse(outcome.result.data)
          .warnings.filter((w) => w.id === "W10");
      };
      expect(await w10()).toEqual([]);

      recordMailFailure({ db, clock: t.clock }, newId(MailId));
      recordMailFailure({ db, clock: t.clock }, newId(MailId));
      expect(await w10()).toEqual([{ id: "W10", count: 2 }]);

      t.clock.advance(MAIL_FAILED_WARN_MS + 1);
      expect(await w10()).toEqual([]);
    });
  });
});
