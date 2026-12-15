// Shared tab semantics for the encrypted header scan and the final live query.
import type { MailId, AddressId } from "../shared/ids";
import type { MailKind } from "../shared/codes";

type Tab = "inbox" | "all" | "quarantine" | "action" | "trash";
export type MailFilter = {
  tab?: Tab;
  pending_mail_ids?: readonly MailId[];
  address_id?: AddressId | null;
  kind?: MailKind | null;
  since?: number | null;
  hideAuth?: boolean;
};

export function mailStatus(
  filter: MailFilter,
  params: (string | number | null)[],
) {
  switch (filter.tab) {
    case "action":
      if (filter.pending_mail_ids?.length) {
        params.push(JSON.stringify(filter.pending_mail_ids));
        return "(m.status='quarantined' OR (m.status!='discarded' AND m.id IN (SELECT value FROM json_each(?))))";
      }
      return "m.status='quarantined'";
    case "quarantine":
      return "m.status='quarantined'";
    case "all":
      return "m.status!='discarded'";
    case "trash":
      return "m.status='discarded'";
    case "inbox":
    case undefined:
      return "m.status='normal'";
  }
}

export function mailCandidates(filter: MailFilter) {
  const params: (string | number)[] = [];
  const clauses = [mailStatus(filter, params)];
  if (!filter.tab) clauses.push("m.hidden_from_agents=0");
  if (filter.hideAuth) clauses.push("m.kind!='auth'");
  if (filter.address_id) {
    clauses.push("m.address_id=?");
    params.push(filter.address_id);
  }
  if (filter.kind) {
    clauses.push("m.kind=?");
    params.push(filter.kind);
  }
  if (filter.since != null) {
    clauses.push("m.received_at>=?");
    params.push(filter.since);
  }
  return { where: clauses.join(" AND "), params };
}
