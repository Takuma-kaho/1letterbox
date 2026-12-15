import { putMailFile, sealFixture } from "./fixtures";
// Cross-entry integration for two independent stores under the same Worker.
import { env, exports } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { z } from "zod";
import {
  ZipReader,
  Uint8ArrayReader,
  TextWriter,
} from "@zip.js/zip.js/lib/zip-core-custom.js";
import { agentRoute, sessionRoute } from "../../src/ops/auth/route";
import { verifyAgentCredential } from "../../src/ops/core/run-operation";
import {
  AttachmentId,
  MailId,
  newId,
  UserId,
  SessionId,
} from "../../src/shared/ids";
import { insertAddress } from "../../src/store/addresses";
import {
  insertCredential,
  deleteCredentialsByAgent,
} from "../../src/store/agent-credentials";
import { registerAccessRoute } from "../../src/store/access-routes";
import { directory } from "../../src/store/directory";
import { openPersonalStore, tenantOf } from "../../src/store/data-store";
import { insertMail, insertAttachment } from "../../src/store/mails";
import { ORIGIN, mcpRequest, addSession } from "../helpers/app";
import { addressRow, mailRow, oauthCredentialRow } from "../helpers/rows";
import { account, api, personal, setup, route } from "./fixtures";

beforeAll(async () => {
  await setup();
});
function get(token: string, path: string) {
  return exports.default.fetch(ORIGIN + path, {
    headers: { Cookie: "__Host-session=" + token },
  });
}

it("SEC26 refuses the legacy store, missing owners, stale sessions and inconsistent bindings", async () => {
  const a = await account("first");
  await personal(a.id, async (db, kv) => {
    await expect(
      registerAccessRoute(
        env,
        { db, kv },
        a.id,
        { kind: "session", target: newId(SessionId) },
        a.token,
      ),
    ).rejects.toThrow("Duplicate local route");
    const stored = JSON.stringify([...kv.list({ prefix: "route:" })]);
    expect(stored).not.toContain(a.key);
    expect(stored).not.toContain(a.token);
  });
  const legacy = await addSession();
  expect((await api(legacy)).status).toBe(401);
  await route(a.id, "session", legacy);
  expect((await api(legacy)).status).toBe(401);
  expect(await openPersonalStore(env, newId(UserId))).toBeNull();
  expect(() => tenantOf(env)).toThrow();
  expect(await agentRoute(env, null)).toBeNull();
  expect(await sessionRoute(env, null)).toBeNull();
  expect(() => directory({ ...env, HOSTED_WRAP_KEY: "" })).toThrow();
  expect(() =>
    directory({ ...env, HOSTED_LINK_KEY: directory(env).wrap }),
  ).toThrow();
  expect(() => directory({ ...env, HOSTED_ROUTE_KEY: "YQ==" })).toThrow();
  expect(
    (
      await exports.default.fetch(ORIGIN + "/api/ops/list_sessions", {
        method: "POST",
        headers: { Origin: "https://other.example" },
      })
    ).status,
  ).toBe(403);
  expect((await get(a.token, "/unknown")).status).toBe(404);
  expect(
    (await exports.default.fetch(ORIGIN + "/files/none", { method: "POST" }))
      .status,
  ).toBe(405);
  await personal(a.id, (db) => db.run("DELETE FROM sessions"));
  expect((await api(a.token)).status).toBe(401);
});

it("SEC15 keeps same-name agents separate, retiring the prior connection only on first use", async () => {
  const a = await account("same"),
    b = await account("same");
  const newer = oauthCredentialRow(a.agent.id, "new-client");
  await personal(a.id, (db, kv) => {
    insertCredential(db, newer);
    return registerAccessRoute(
      env,
      { db, kv },
      a.id,
      { kind: "oauth", target: newer.id },
      newer.id,
    );
  });
  const next = { method: "oauth", credential_id: newer.id } as const;
  const old = { method: "oauth", credential_id: a.oauth.id } as const;
  const scoped = await agentRoute(env, next);
  if (!scoped) throw new Error("Missing test account");
  expect(await verifyAgentCredential(scoped, next, "exchange")).toBe(true);
  expect(await verifyAgentCredential(scoped, old)).toBe(true);
  expect(await verifyAgentCredential(scoped, next)).toBe(true);
  expect(await verifyAgentCredential(scoped, old)).toBe(false);
  expect(await agentRoute(env, old)).toBeNull();
  expect(await agentRoute(env, next)).not.toBeNull();
  const [one, two] = await Promise.all([
    api(a.token, "get_home_summary"),
    api(b.token, "get_home_summary"),
  ]);
  expect(await one.text()).toContain(a.agent.id);
  expect(await two.text()).not.toContain(a.agent.id);
  await personal(a.id, (db) => deleteCredentialsByAgent(db, a.agent.id));
  expect(await verifyAgentCredential(scoped, next, "exchange")).toBe(false);
  expect((await mcpRequest("tools/list", {}, a.key)).status).toBe(401);
  expect((await mcpRequest("tools/list", {}, b.key)).status).toBe(200);
});

it("SEC15 isolates Web frames, raw mail, attachments and exports even with identical local IDs", async () => {
  const a = await account("same"),
    b = await account("same");
  const id = newId(MailId),
    file = newId(AttachmentId);
  const address = addressRow();
  async function seed(owner: UserId, text: string) {
    const mail = mailRow({
      id,
      address_id: address.id,
      raw_key: owner + "/" + id + "/raw",
    });
    const key = owner + "/" + id + "/" + file;
    await putMailFile(
      owner,
      mail.raw_key,
      "From: test@example.net\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>" +
        text +
        "</p>",
    );
    await putMailFile(owner, key, text);
    await personal(owner, (db) => {
      insertAddress(db, address);
      insertMail(db, mail);
      insertAttachment(db, {
        id: file,
        mail_id: id,
        name: "report.txt",
        content_key: key,
        type: "text/plain",
        size: text.length,
        checked: true,
        blocked: null,
      });
    });
  }
  await Promise.all([seed(a.id, "first-inbox"), seed(b.id, "second-inbox")]);
  await Promise.all([sealFixture(a.id, id), sealFixture(b.id, id)]);
  const body = await (
    await api(a.token, "read_any_mail", { mail_id: id })
  ).json();
  const path = z
    .object({ data: z.object({ html_frame_path: z.string() }) })
    .parse(body).data.html_frame_path;
  expect(await (await get(a.token, path)).text()).toContain("first-inbox");
  expect((await get(b.token, path)).status).not.toBe(200);
  expect((await exports.default.fetch(ORIGIN + path)).status).toBe(401);
  const download = "/api/attachments/" + file;
  const readFile = async (token: string) =>
    new TextDecoder().decode(await (await get(token, download)).arrayBuffer());
  expect(await readFile(a.token)).toBe("first-inbox");
  expect(await readFile(b.token)).toBe("second-inbox");
  expect(
    await (
      await api(a.token, "set_sender_kind", {
        sender: "news@example.net",
        kind: "promo",
        request_key: "export-rule",
      })
    ).json(),
  ).toMatchObject({ status: "ok" });
  expect(
    await (
      await api(a.token, "change_agent_permission", {
        agent_id: a.agent.id,
        item: "attachment",
        action: "set",
        value: { sender: "@files.example", mode: "ask" },
      })
    ).json(),
  ).toMatchObject({ status: "ok" });
  const password = "an example test password";
  const zip = await api(a.token, "export_data", { password });
  const reader = new ZipReader(
    new Uint8ArrayReader(new Uint8Array(await zip.arrayBuffer())),
    { password },
  );
  const entries = await reader.getEntries();
  const rules = entries.find(
    (entry) => entry.filename === "data/attachment_rules.json",
  );
  if (!rules || rules.directory) throw new Error("Missing exported file rules");
  expect(await rules.getData(new TextWriter())).toContain("@files.example");
  const kinds = entries.find(
    (entry) => entry.filename === "data/sender_kinds.json",
  );
  if (!kinds || kinds.directory) throw new Error("Missing exported rules");
  expect(await kinds.getData(new TextWriter())).toContain("news@example.net");
  const eml = entries.find(
    (entry) => entry.filename === "mails/" + id + ".eml",
  );
  if (!eml || eml.directory) throw new Error("Missing exported mail");
  const exported = await eml.getData(new TextWriter());
  expect(exported).toContain("first-inbox");
  expect(exported).not.toContain("second-inbox");
  await reader.close();
  // Simulate an alarm that has not run yet.
  await personal(a.id, (db) => db.run("UPDATE mails SET delete_at=1"));
  expect((await get(a.token, download)).status).toBe(404);
  expect((await get(a.token, path)).status).toBe(404);
  expect(
    await (await api(a.token, "read_any_mail", { mail_id: id })).json(),
  ).toMatchObject({ status: "not_found" });
  expect(await readFile(b.token)).toBe("second-inbox");
});

it("SEC26 rejects a local owner that does not match the name of the object", async () => {
  const a = await account("wrong-store");
  await personal(a.id, (db) => db.run("UPDATE users SET id=?", newId(UserId)));
  expect((await api(a.token)).status).toBe(401);
  expect((await mcpRequest("tools/list", {}, a.key)).status).toBe(401);
});
