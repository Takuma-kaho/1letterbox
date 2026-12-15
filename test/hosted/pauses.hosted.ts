import { it, expect } from "vitest";
import { account, personal, setup } from "./fixtures";
import { agentRow, addressRow } from "../helpers/rows";
import { insertAgent, findAgent, resumeAgent } from "../../src/store/agents";
import {
  insertAddress,
  findAddress,
  resumeAddress,
} from "../../src/store/addresses";
import {
  pauseExcess,
  releasePause,
  planPaused,
} from "../../src/store/plan-pauses";
it("keeps excess resources paused until explicitly released and preserves safety holds", async () => {
  await setup();
  const { id, agent } = await account("primary");
  await personal(id, (db) => {
    const second = agentRow({ name: "second" }),
      held = agentRow({
        name: "held",
        status: "suspended",
        suspended_reason: "anomaly",
      });
    insertAgent(db, second);
    insertAgent(db, held);
    const addr = addressRow();
    insertAddress(db, addr);
    const keep = { agents: [agent.id], addresses: [], connections: [] };
    pauseExcess(db, keep, 50);
    pauseExcess(db, keep, 51);
    expect(planPaused(db, agent.id)).toBe(false);
    expect(() => resumeAgent(db, second.id)).toThrow();
    expect(() => resumeAddress(db, addr.id)).toThrow();
    for (const item of [second, held, addr]) releasePause(db, item.id);
    expect(findAgent(db, second.id)?.status).toBe("active");
    expect(findAddress(db, addr.id)?.status).toBe("active");
    expect(findAgent(db, held.id)?.suspended_reason).toBe("anomaly");
  });
});
